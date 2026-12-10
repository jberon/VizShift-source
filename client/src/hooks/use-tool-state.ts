import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import type { ApiError } from "@/lib/queryClient";
import {
  clearToolStateRecovery,
  readToolStateRecovery,
  writeToolStateRecovery,
} from "@/lib/toolStateRecovery";

export type ToolStateStatus =
  | "loading"
  | "restored"
  | "recovered"
  | "dirty"
  | "saving"
  | "saved"
  | "error"
  | "conflict"
  | "idle";

const DEFAULT_DEBOUNCE_MS = 1500;

interface ToolStateResponse<T> {
  toolKey: string;
  state: T | null;
  revision: number;
  updatedAt: string | null;
}

export interface UseToolStateAutosaveOptions<T> {
  toolKey: string;
  state: T;
  restore: (saved: T) => void;
  sanitize?: (state: T) => T;
  debounceMs?: number;
}

export function useToolStateAutosave<T>(options: UseToolStateAutosaveOptions<T>) {
  const { toolKey, state, restore, sanitize, debounceMs = DEFAULT_DEBOUNCE_MS } = options;
  const sanitized = sanitize ? sanitize(state) : state;
  const serialized = JSON.stringify(sanitized);
  const { data: sessionUser } = useQuery<{ id?: unknown } | null>({
    queryKey: ["/api/auth/me"],
    retry: false,
    staleTime: 60_000,
  });
  const ownerId =
    sessionUser && typeof sessionUser.id === "string" && sessionUser.id.length > 0
      ? sessionUser.id
      : null;

  const [status, setStatus] = useState<ToolStateStatus>("loading");
  const [hydrated, setHydrated] = useState(false);
  const [authoritativeComplete, setAuthoritativeComplete] = useState(false);
  const authoritativeOwnerRef = useRef<string | null>(null);
  const hydratedRef = useRef(false);
  const mountedRef = useRef(true);
  const revisionRef = useRef(0);
  const acknowledgedRef = useRef<string | null>(null);
  const baselineRef = useRef<string | null>(null);
  const hydrationTargetRef = useRef<string | null>(null);
  const dirtyRef = useRef(false);
  const latestRef = useRef(serialized);
  latestRef.current = serialized;
  const queuedRef = useRef<string | null>(null);
  const inFlightRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const conflictRef = useRef<ToolStateResponse<T> | null>(null);
  const restoreRef = useRef(restore);
  restoreRef.current = restore;
  const sanitizeRef = useRef(sanitize);
  sanitizeRef.current = sanitize;

  const query = useQuery<ToolStateResponse<T>>({
    queryKey: ["/api/tool-state", toolKey],
    staleTime: Infinity,
    retry: false,
    // A remount must not hydrate a recovery envelope from stale React Query
    // data. The explicit refetch below is the authority for every mount.
    enabled: false,
  });

  useEffect(() => {
    setAuthoritativeComplete(false);
    authoritativeOwnerRef.current = null;
    if (!ownerId) return;
    let active = true;
    void query.refetch({ throwOnError: false }).finally(() => {
      if (active) {
        authoritativeOwnerRef.current = ownerId;
        setAuthoritativeComplete(true);
      }
    });
    return () => {
      active = false;
    };
    // refetch is stable for this query key; toolKey remounts get a new query.
  }, [toolKey, ownerId]);

  const pump = useCallback(async () => {
    if (!ownerId || inFlightRef.current || !queuedRef.current) return;
    const snapshot = queuedRef.current;
    queuedRef.current = null;
    inFlightRef.current = true;
    if (mountedRef.current) setStatus("saving");
    try {
      const response = await apiRequest("PUT", `/api/tool-state/${toolKey}`, {
        state: JSON.parse(snapshot),
        expectedRevision: revisionRef.current,
      });
      const result = (await response.json()) as ToolStateResponse<T>;
      if (!Number.isSafeInteger(result.revision) || result.revision <= revisionRef.current) {
        throw new Error("Invalid tool-state revision");
      }
      revisionRef.current = result.revision;
      acknowledgedRef.current = snapshot;
      inFlightRef.current = false;

      // Only announce/clear recovery when the response acknowledges the newest
      // snapshot. An older successful request must not make newer edits clean.
      if (snapshot === latestRef.current && queuedRef.current === null) {
        dirtyRef.current = false;
        clearToolStateRecovery(ownerId, toolKey);
        if (mountedRef.current) setStatus("saved");
      } else {
        const newest = queuedRef.current ?? latestRef.current;
        queuedRef.current = newest;
        if (timerRef.current) {
          clearTimeout(timerRef.current);
          timerRef.current = null;
        }
        writeToolStateRecovery<T>(ownerId, toolKey, newest, revisionRef.current);
        if (mountedRef.current) setStatus("dirty");
        void pump();
      }
    } catch (error) {
      inFlightRef.current = false;
      // The request may have reached the server. Do not blindly issue another
      // write with the old revision; preserve the newest snapshot for a remount
      // GET (or a later edit) to establish the authoritative revision first.
      const newest = queuedRef.current ?? latestRef.current;
      queuedRef.current = null;
      dirtyRef.current = true;
      writeToolStateRecovery<T>(ownerId, toolKey, newest, revisionRef.current);
      const apiError = error as ApiError;
      const body = apiError?.status === 409 ? apiError.body : null;
      if (
        body &&
        typeof body === "object" &&
        Number.isSafeInteger((body as ToolStateResponse<T>).revision) &&
        (body as ToolStateResponse<T>).state !== null
      ) {
        const conflict = body as ToolStateResponse<T>;
        const serverState = sanitizeRef.current
          ? sanitizeRef.current(conflict.state as T)
          : conflict.state;
        const serverSerialized = JSON.stringify(serverState);

        // A stale request can lose the CAS race to an earlier request carrying
        // the exact same snapshot (especially across navigation/remount). That
        // 409 is an acknowledgement, not a user-visible conflict.
        if (serverSerialized === snapshot || serverSerialized === newest) {
          revisionRef.current = conflict.revision;
          acknowledgedRef.current = serverSerialized;
          if (serverSerialized === newest) {
            dirtyRef.current = false;
            clearToolStateRecovery(ownerId, toolKey);
            if (mountedRef.current) setStatus("saved");
          } else {
            queuedRef.current = newest;
            writeToolStateRecovery<T>(ownerId, toolKey, newest, revisionRef.current);
            if (mountedRef.current) setStatus("dirty");
            void pump();
          }
        } else {
          conflictRef.current = conflict;
          if (mountedRef.current) setStatus("conflict");
        }
      } else if (mountedRef.current) {
        setStatus("error");
      }
    }
  }, [toolKey, ownerId]);

  useEffect(() => {
    if (
      !ownerId ||
      hydratedRef.current ||
      !authoritativeComplete ||
      authoritativeOwnerRef.current !== ownerId
    ) {
      return;
    }
    hydratedRef.current = true;
    const server = query.isError ? null : query.data;
    revisionRef.current =
      server && Number.isSafeInteger(server.revision) && server.revision >= 0 ? server.revision : 0;
    const recovery = readToolStateRecovery<T>(ownerId, toolKey);

    if (recovery) {
      const recovered = sanitizeRef.current ? sanitizeRef.current(recovery.state) : recovery.state;
      const recoveredSerialized = JSON.stringify(recovered);
      const serverSerialized =
        server?.state !== null && typeof server?.state === "object"
          ? JSON.stringify(sanitizeRef.current ? sanitizeRef.current(server.state) : server.state)
          : null;
      // The prior request may have committed just as navigation happened.
      // Authoritative equality means it is acknowledged, not a conflict.
      if (server && serverSerialized === recoveredSerialized && server.state !== null) {
        restoreRef.current(server.state);
        acknowledgedRef.current = recoveredSerialized;
        baselineRef.current = recoveredSerialized;
        hydrationTargetRef.current = recoveredSerialized;
        clearToolStateRecovery(ownerId, toolKey);
        setStatus("restored");
        setHydrated(true);
        return;
      }
      // Keep the revision captured with the unsaved snapshot. If another tab
      // advanced the server since then, the retry must receive 409 rather than
      // laundering the old recovery through the newly-read revision.
      revisionRef.current = recovery.expectedRevision;
      restoreRef.current(recovered);
      latestRef.current = recoveredSerialized;
      baselineRef.current = recoveredSerialized;
      hydrationTargetRef.current = recoveredSerialized;
      dirtyRef.current = true;
      queuedRef.current = recoveredSerialized;
      // CAS prevents this envelope from silently replacing work changed in
      // another tab.
      writeToolStateRecovery<T>(
        ownerId,
        toolKey,
        recoveredSerialized,
        recovery.expectedRevision,
      );
      setStatus("recovered");
    } else if (server?.state !== null && typeof server?.state === "object") {
      restoreRef.current(server.state);
      const restored = sanitizeRef.current ? sanitizeRef.current(server.state) : server.state;
      acknowledgedRef.current = JSON.stringify(restored);
      hydrationTargetRef.current = acknowledgedRef.current;
      setStatus("restored");
    } else {
      acknowledgedRef.current = latestRef.current;
      setStatus("idle");
    }
    setHydrated(true);
  }, [authoritativeComplete, query.isError, query.data, toolKey, ownerId]);

  useEffect(() => {
    if (!hydrated || !ownerId) return;
    // restore() commonly schedules parent state updates. Do not interpret the
    // pre-restore render as a user edit and overwrite the recovered/server
    // snapshot. If a page clamps old data and never converges, it remains
    // deliberately unsaved rather than silently replacing that data.
    if (hydrationTargetRef.current !== null) {
      if (serialized !== hydrationTargetRef.current) return;
      hydrationTargetRef.current = null;
    }
    if (baselineRef.current === null) baselineRef.current = serialized;
    if (!dirtyRef.current && serialized === baselineRef.current) return;
    if (serialized === acknowledgedRef.current && !dirtyRef.current) return;

    dirtyRef.current = true;
    latestRef.current = serialized;
    writeToolStateRecovery<T>(ownerId, toolKey, serialized, revisionRef.current);
    setStatus((current) => (current === "recovered" ? current : "dirty"));
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      queuedRef.current = latestRef.current;
      void pump();
    }, debounceMs);
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [hydrated, serialized, toolKey, ownerId, debounceMs, pump]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (timerRef.current) clearTimeout(timerRef.current);
      if (ownerId && hydratedRef.current && dirtyRef.current) {
        writeToolStateRecovery<T>(
          ownerId,
          toolKey,
          latestRef.current,
          revisionRef.current,
        );
      }
    };
  }, [toolKey, ownerId]);

  const retry = useCallback(async () => {
    if (!ownerId || !hydratedRef.current) return;
    const result = await query.refetch({ throwOnError: false });
    const server = result.data;
    const snapshot = latestRef.current;
    if (!server || result.isError) {
      if (mountedRef.current) setStatus("error");
      return;
    }
    const serverSerialized = server.state === null ? null : JSON.stringify(server.state);
    if (serverSerialized === snapshot) {
      revisionRef.current = server.revision;
      acknowledgedRef.current = snapshot;
      dirtyRef.current = false;
      clearToolStateRecovery(ownerId, toolKey);
      if (mountedRef.current) setStatus("saved");
      return;
    }
    // Retrying after an unknown outcome is safe only when the authoritative
    // revision has not moved. Otherwise require an explicit user decision.
    if (server.revision === revisionRef.current) {
      queuedRef.current = snapshot;
      if (mountedRef.current) setStatus("saving");
      void pump();
      return;
    }
    conflictRef.current = server;
    if (mountedRef.current) setStatus("conflict");
  }, [pump, query, toolKey, ownerId]);

  const keepMine = useCallback(() => {
    if (!ownerId) return;
    const conflict = conflictRef.current;
    if (!conflict) return;
    // This is an intentional overwrite selected by the user, fenced against
    // exactly the revision shown in the conflict UI.
    revisionRef.current = conflict.revision;
    conflictRef.current = null;
    queuedRef.current = latestRef.current;
    writeToolStateRecovery<T>(ownerId, toolKey, latestRef.current, revisionRef.current);
    if (mountedRef.current) setStatus("saving");
    void pump();
  }, [pump, toolKey, ownerId]);

  const useServerVersion = useCallback(() => {
    if (!ownerId) return;
    const conflict = conflictRef.current;
    if (!conflict || conflict.state === null) return;
    const serverSerialized = JSON.stringify(conflict.state);
    revisionRef.current = conflict.revision;
    acknowledgedRef.current = serverSerialized;
    latestRef.current = serverSerialized;
    baselineRef.current = serverSerialized;
    hydrationTargetRef.current = serverSerialized;
    dirtyRef.current = false;
    queuedRef.current = null;
    conflictRef.current = null;
    clearToolStateRecovery(ownerId, toolKey);
    restoreRef.current(conflict.state);
    if (mountedRef.current) setStatus("restored");
  }, [toolKey, ownerId]);

  return {
    status,
    isRestoring: status === "loading",
    isDirty: status === "dirty" || status === "saving" || status === "error" || status === "recovered" || status === "conflict",
    retry,
    keepMine,
    useServerVersion,
  };
}
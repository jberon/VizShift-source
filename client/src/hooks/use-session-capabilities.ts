import { useQuery } from "@tanstack/react-query";

export type SessionRole = "admin" | "analyst" | "viewer";

interface SessionUser {
  role?: unknown;
}

export interface SessionCapabilities {
  role: SessionRole | null;
  isAdmin: boolean;
  isAuthenticated: boolean;
  isPending: boolean;
  isError: boolean;
  canEdit: boolean;
  canDelete: boolean;
  canManageUsers: boolean;
  canViewExecutive: boolean;
  canExport: boolean;
}

const NO_CAPABILITIES: Omit<SessionCapabilities, "isPending" | "isError"> = {
  role: null,
  isAdmin: false,
  isAuthenticated: false,
  canEdit: false,
  canDelete: false,
  canManageUsers: false,
  canViewExecutive: false,
  canExport: false,
};

function isSessionRole(role: unknown): role is SessionRole {
  return role === "admin" || role === "analyst" || role === "viewer";
}

export function deriveSessionCapabilities({
  user,
  isPending,
  isFetching,
  isError,
}: {
  user: SessionUser | null | undefined;
  isPending: boolean;
  isFetching: boolean;
  isError: boolean;
}): SessionCapabilities {
  const unresolved = Boolean(isPending || isFetching);
  const failed = Boolean(isError);
  if (
    unresolved ||
    failed ||
    !user ||
    typeof user !== "object" ||
    Array.isArray(user) ||
    !isSessionRole(user.role)
  ) {
    return {
      ...NO_CAPABILITIES,
      isPending: unresolved,
      isError: failed,
    };
  }

  const role = user.role;
  const isAdmin = role === "admin";
  const isAnalystPlus = isAdmin || role === "analyst";

  return {
    role,
    isAdmin,
    isAuthenticated: true,
    isPending: false,
    isError: false,
    canEdit: isAnalystPlus,
    canDelete: isAdmin,
    canManageUsers: isAdmin,
    canViewExecutive: isAnalystPlus,
    canExport: isAnalystPlus,
  };
}

/**
 * The sole client capability source. The signed-in account returned by
 * /api/auth/me is the only input; browser storage and UI-selected roles are
 * deliberately excluded. Every unresolved or failed state denies privileges.
 */
export function useSessionCapabilities(): SessionCapabilities {
  const {
    data: user,
    isPending,
    isFetching,
    isError,
  } = useQuery<SessionUser | null>({
    queryKey: ["/api/auth/me"],
    retry: false,
    staleTime: 60_000,
  });

  return deriveSessionCapabilities({
    user,
    isPending,
    isFetching,
    isError,
  });
}
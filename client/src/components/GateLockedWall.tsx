import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { GatePasswordDialog } from "@/components/GatePasswordDialog";
import { onGateLocked } from "@/lib/queryClient";

/**
 * Download unlock flow (user decision 2026-08-14: the shared password
 * "arises only for a download"). The server returns 401 { code:
 * "GATE_LOCKED" } exclusively from the gate-guarded download endpoints, so
 * this dialog opens only when a download attempt hits the locked gate —
 * browsing never triggers it. After a successful unlock every query is
 * invalidated so the interrupted request recovers without a manual refresh.
 * On installs where the gate never fires (dev/local, enterprise with real
 * auth) this renders nothing.
 */
export function GateLockedWall() {
  const [open, setOpen] = useState(false);
  const queryClient = useQueryClient();

  useEffect(() => onGateLocked(() => setOpen(true)), []);

  return (
    <GatePasswordDialog
      open={open}
      onOpenChange={setOpen}
      onUnlocked={() => {
        setOpen(false);
        void queryClient.invalidateQueries();
      }}
      title="Download Password Required"
      description="Downloads on this portal are protected by a shared password. Enter it to unlock your download."
    />
  );
}

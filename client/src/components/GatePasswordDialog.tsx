import { useEffect, useRef, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Lock, Loader2 } from "lucide-react";
import { apiRequest } from "@/lib/queryClient";

export type GateStatus = { unlocked: boolean };

export function useGateStatus() {
  return useQuery<GateStatus>({
    queryKey: ["/api/gate/status"],
    staleTime: 60_000,
  });
}

interface GatePasswordDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onUnlocked?: () => void;
  title?: string;
  description?: string;
}

export function GatePasswordDialog({ open, onOpenChange, onUnlocked, title, description }: GatePasswordDialogProps) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const openRef = useRef(open);
  const dialogGeneration = useRef(0);
  openRef.current = open;
  const queryClient = useQueryClient();

  const changeOpen = (nextOpen: boolean) => {
    if (!nextOpen && openRef.current) dialogGeneration.current++;
    openRef.current = nextOpen;
    onOpenChange(nextOpen);
  };

  useEffect(() => {
    if (!open) {
      setPassword("");
      setError(null);
    }
  }, [open]);

  const unlock = useMutation({
    mutationFn: async (pw: string) => {
      const res = await apiRequest("POST", "/api/gate/unlock", { password: pw });
      return res.json() as Promise<GateStatus>;
    },
    onMutate: () => dialogGeneration.current,
    onSuccess: (_data, _password, generation) => {
      queryClient.setQueryData(["/api/gate/status"], { unlocked: true });
      // An in-flight unlock may finish after the user dismisses the dialog.
      // Do not start a download for a canceled or subsequently reopened intent.
      if (openRef.current && generation === dialogGeneration.current) {
        onUnlocked?.();
        changeOpen(false);
      }
    },
    onError: (_error, _password, generation) => {
      if (openRef.current && generation === dialogGeneration.current) {
        setError("Incorrect password. Please try again.");
      }
    },
  });

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogContent className="sm:max-w-md" data-testid="dialog-gate-password">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Lock className="h-4 w-4" />
            {title ?? "Password Required"}
          </DialogTitle>
          <DialogDescription>
            {description ?? "Enter the shared password to continue."}
          </DialogDescription>
        </DialogHeader>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setError(null);
            if (password.trim()) unlock.mutate(password);
          }}
          className="space-y-3"
        >
          <div className="space-y-2">
            <Label htmlFor="gate-password">Password</Label>
            <Input
              id="gate-password"
              type="password"
              autoFocus
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter shared password"
              data-testid="input-gate-password"
            />
            {error && (
              <p className="text-sm text-destructive" data-testid="text-gate-error">{error}</p>
            )}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => changeOpen(false)} data-testid="button-gate-cancel">
              Cancel
            </Button>
            <Button type="submit" disabled={unlock.isPending || !password.trim()} data-testid="button-gate-unlock">
              {unlock.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : "Unlock"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

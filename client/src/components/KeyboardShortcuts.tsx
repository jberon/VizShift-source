import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Keyboard } from "lucide-react";
import { Badge } from "@/components/ui/badge";

interface Shortcut {
  keys: string[];
  description: string;
  action: () => void;
}

interface KeyboardShortcutsProps {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  hideTrigger?: boolean;
}

export function KeyboardShortcuts({
  open,
  onOpenChange,
  hideTrigger,
}: KeyboardShortcutsProps = {}) {
  const [, setLocation] = useLocation();
  const [showHelp, setShowHelp] = useState(false);
  const isOpen = open !== undefined ? open : showHelp;
  const setOpen = onOpenChange ?? setShowHelp;

  const shortcuts: Shortcut[] = [
    { keys: ["Ctrl", "U"], description: "Go to Upload", action: () => setLocation("/upload") },
    { keys: ["Ctrl", "D"], description: "Go to Command Center", action: () => setLocation("/command-center") },
    { keys: ["Ctrl", "Q"], description: "Go to Queue", action: () => setLocation("/queue") },
    { keys: ["Ctrl", "E"], description: "Go to Executive Dashboard", action: () => setLocation("/executive") },
    { keys: ["Ctrl", "R"], description: "Go to ROI Tracking", action: () => setLocation("/roi-tracking") },
    { keys: ["Ctrl", "H"], description: "Go to Home", action: () => setLocation("/") },
    { keys: ["?"], description: "Show keyboard shortcuts", action: () => setOpen(true) },
  ];

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        return;
      }

      if (e.key === "?" && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        setOpen(true);
        return;
      }

      if (e.ctrlKey || e.metaKey) {
        const key = e.key.toLowerCase();
        
        const shortcut = shortcuts.find(s => 
          s.keys.length === 2 && 
          s.keys[0] === "Ctrl" && 
          s.keys[1].toLowerCase() === key
        );

        if (shortcut) {
          e.preventDefault();
          shortcut.action();
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [shortcuts]);

  return (
    <>
      {!hideTrigger && (
        <Button
          size="icon"
          variant="ghost"
          onClick={() => setOpen(true)}
          data-testid="button-keyboard-shortcuts"
          title="Keyboard shortcuts (?)"
        >
          <Keyboard className="h-4 w-4" />
        </Button>
      )}

      <Dialog open={isOpen} onOpenChange={setOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Keyboard className="h-5 w-5" />
              Keyboard Shortcuts
            </DialogTitle>
            <DialogDescription>
              Use these shortcuts to navigate quickly
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3">
            {shortcuts.map((shortcut, index) => (
              <div
                key={index}
                className="flex items-center justify-between py-2 border-b border-border last:border-0"
              >
                <span className="text-sm text-muted-foreground">{shortcut.description}</span>
                <div className="flex gap-1">
                  {shortcut.keys.map((key, i) => (
                    <Badge key={i} variant="outline" className="font-mono text-xs">
                      {key}
                    </Badge>
                  ))}
                </div>
              </div>
            ))}
          </div>

          <div className="text-xs text-muted-foreground mt-4">
            Press <Badge variant="outline" className="font-mono text-xs mx-1">?</Badge> anywhere to show this help
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

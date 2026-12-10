import { useState } from "react";
import { Button } from "@/components/ui/button";
import { 
  Popover, 
  PopoverContent, 
  PopoverTrigger 
} from "@/components/ui/popover";
import { Link } from "wouter";
import { 
  Zap, 
  Upload, 
  ListTodo, 
  FileText, 
  BarChart3, 
  HelpCircle,
  MessageSquare,
  Download,
  Play
} from "lucide-react";

interface QuickAction {
  icon: typeof Upload;
  label: string;
  description: string;
  href?: string;
  onClick?: () => void;
}

const quickActions: QuickAction[] = [
  {
    icon: Upload,
    label: "Upload Files",
    description: "Start a new conversion",
    href: "/upload",
  },
  {
    icon: ListTodo,
    label: "View Queue",
    description: "Check conversion status",
    href: "/queue",
  },
  {
    icon: FileText,
    label: "Generate Report",
    description: "Export conversion reports",
    href: "/reports",
  },
  {
    icon: BarChart3,
    label: "View Dashboard",
    description: "See migration overview",
    href: "/command-center",
  },
  {
    icon: Play,
    label: "Run Assessment",
    description: "Check migration readiness",
    href: "/readiness-assessment",
  },
  {
    icon: HelpCircle,
    label: "Get Help",
    description: "AI assistant & docs",
    href: "/ai-assistant",
  },
];

export function QuickActions() {
  const [open, setOpen] = useState(false);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button 
          size="lg"
          variant="default"
          className="fixed bottom-20 right-6 rounded-full shadow-lg z-40 p-3"
          data-testid="button-quick-actions"
        >
          <Zap className="h-5 w-5" />
        </Button>
      </PopoverTrigger>
      <PopoverContent 
        align="end" 
        side="top" 
        className="w-72 p-2"
        data-testid="popover-quick-actions"
      >
        <div className="space-y-1">
          <p className="text-sm font-medium px-2 py-1.5 text-muted-foreground">
            Quick Actions
          </p>
          {quickActions.map((action) => (
            action.href ? (
              <Link key={action.label} href={action.href}>
                <button
                  className="w-full flex items-center gap-3 px-2 py-2 rounded-md hover-elevate text-left"
                  onClick={() => setOpen(false)}
                  data-testid={`button-quick-${action.label.toLowerCase().replace(/\s+/g, '-')}`}
                >
                  <div className="p-1.5 rounded-md bg-primary/10">
                    <action.icon className="h-4 w-4 text-primary" />
                  </div>
                  <div>
                    <p className="text-sm font-medium">{action.label}</p>
                    <p className="text-xs text-muted-foreground">{action.description}</p>
                  </div>
                </button>
              </Link>
            ) : (
              <button
                key={action.label}
                className="w-full flex items-center gap-3 px-2 py-2 rounded-md hover-elevate text-left"
                onClick={() => {
                  action.onClick?.();
                  setOpen(false);
                }}
                data-testid={`button-quick-${action.label.toLowerCase().replace(/\s+/g, '-')}`}
              >
                <div className="p-1.5 rounded-md bg-primary/10">
                  <action.icon className="h-4 w-4 text-primary" />
                </div>
                <div>
                  <p className="text-sm font-medium">{action.label}</p>
                  <p className="text-xs text-muted-foreground">{action.description}</p>
                </div>
              </button>
            )
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}

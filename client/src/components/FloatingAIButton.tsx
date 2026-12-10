import { useState, useRef, useEffect, useCallback } from "react";
import { createPortal } from "react-dom";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Bot, X, Send, Sparkles, MessageCircle, Loader2, RotateCcw, Upload, BarChart3, RefreshCw, Lightbulb, Copy, Check, ThumbsUp, ThumbsDown, ArrowRight, AlertCircle, TrendingUp, Mic, MicOff, History, Bell, Play, Pause, FileText, Clock, ChevronRight, AlertTriangle, CheckCircle, FileUp, Gauge, Zap, Maximize2, Minimize2 } from "lucide-react";
import { Link, useLocation } from "wouter";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import ReactMarkdown from "react-markdown";
import type { DashboardStats, ChatConversation, SmartAlert } from "@shared/schema";
import { apiRequest, pollingInterval } from "@/lib/queryClient";

interface Message {
  id: string;
  role: "user" | "assistant";
  content: string;
  isStreaming?: boolean;
  suggestions?: string[];
  feedback?: "up" | "down" | null;
}

const quickActions = [
  { label: "What's my migration status?", Icon: BarChart3 },
  { label: "How do I upload files?", Icon: Upload },
  { label: "Explain DAX translation", Icon: RefreshCw },
  { label: "Show best practices", Icon: Lightbulb },
];

const platformRoutes: Record<string, string> = {
  "/upload": "Upload Files",
  "/dashboard": "Dashboard",
  "/queue": "Conversion Queue",
  "/expressions": "Expressions",
  "/data-sources": "Data Sources",
  "/dependencies": "Dependencies",
  "/executive": "Executive Dashboard",
  "/reports": "Reports",
  "/audit": "Audit Logs",
  "/settings": "Settings",
  "/ai-assistant": "AI Assistant",
  "/regression-testing": "Regression Testing",
  "/adoption-dashboard": "Adoption Dashboard",
  "/calculator": "Migration Calculator",
  "/validation": "Data Validation",
};

const WELCOME_MESSAGE: Message = {
  id: "welcome",
  role: "assistant",
  content: "Hello! I'm **VizShift Assistant** with real-time access to your platform data. I can help you with:\n\n- Migration status and analytics\n- Step-by-step walkthroughs\n- Troubleshooting failed jobs\n- Best practices and recommendations\n\nWhat would you like to know?",
  suggestions: ["What's my current migration progress?", "Show me any failed jobs", "How do I start a new conversion?"]
};

const AI_NOT_CONFIGURED_MESSAGE: Message = {
  id: "ai-not-configured",
  role: "assistant",
  content:
    "**The AI Assistant isn't available in this preview.**\n\n" +
    "VizShift only calls AI through your own OpenAI (or Azure OpenAI) account — it never ships with a built-in key. To turn the assistant on:\n\n" +
    "1. Download VizShift from the **Local Setup** page.\n" +
    "2. Run it on your own server.\n" +
    "3. Sign in as an admin and open **Admin → AI Credentials** to paste in your OpenAI or Azure OpenAI key.\n\n" +
    "Everything else in VizShift — uploads, conversion, batch processing, audit, reports — works without AI.",
};

export function FloatingAIButton() {
  const [isOpen, setIsOpen] = useState(false);
  const [isFullScreen, setIsFullScreen] = useState(false);
  const [activeTab, setActiveTab] = useState<"chat" | "history" | "alerts">("chat");
  const { data: aiStatus } = useQuery<{ configured: boolean }>({
    queryKey: ["/api/ai/status"],
    staleTime: 60_000,
  });
  const aiConfigured = aiStatus?.configured !== false; // assume yes until we hear otherwise
  const [messages, setMessages] = useState<Message[]>([WELCOME_MESSAGE]);

  useEffect(() => {
    if (aiStatus && aiStatus.configured === false) {
      setMessages([AI_NOT_CONFIGURED_MESSAGE]);
    }
  }, [aiStatus]);
  const [input, setInput] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [isListening, setIsListening] = useState(false);
  const [currentConversationId, setCurrentConversationId] = useState<string | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [fileAnalysis, setFileAnalysis] = useState<{
    fileName: string;
    complexityScore: number;
    complexityLevel: "low" | "medium" | "high" | "critical";
    estimatedConversionTime: string;
    riskFactors: { factor: string; severity: "low" | "medium" | "high"; description: string }[];
    recommendations: string[];
    metrics: { label: string; value: string }[];
  } | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const recognitionRef = useRef<{ stop: () => void; start: () => void; continuous: boolean; interimResults: boolean; lang: string; onresult: ((e: { results: ArrayLike<{ 0: { transcript: string } }> }) => void) | null; onend: (() => void) | null; onerror: (() => void) | null } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [, navigate] = useLocation();
  const queryClient = useQueryClient();

  // Fetch platform stats for context chips
  const { data: stats } = useQuery<DashboardStats>({
    queryKey: ["/api/stats"],
    refetchInterval: pollingInterval(30000),
  });

  // Fetch conversation history
  const { data: conversations = [] } = useQuery<ChatConversation[]>({
    queryKey: ["/api/chat/conversations"],
  });

  // Fetch smart alerts
  const { data: alerts = [] } = useQuery<SmartAlert[]>({
    queryKey: ["/api/smart-alerts"],
  });

  // Count active alerts
  const activeAlertCount = alerts.filter(a => a.status === "active").length;

  // Create conversation mutation
  const createConversation = useMutation({
    mutationFn: async (data: { title?: string }) => {
      const res = await apiRequest("POST", "/api/chat/conversations", data);
      return res.json() as Promise<{ id: string; title: string }>;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["/api/chat/conversations"] }),
  });

  // Save message mutation
  const saveMessage = useMutation({
    mutationFn: ({ conversationId, message }: { conversationId: string; message: { role: string; content: string; suggestions?: string[] } }) =>
      apiRequest("POST", `/api/chat/conversations/${conversationId}/messages`, message),
  });

  // Acknowledge alert mutation
  const acknowledgeAlert = useMutation({
    mutationFn: (id: string) => 
      apiRequest("PATCH", `/api/smart-alerts/${id}/acknowledge`, { acknowledgedBy: "user" }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["/api/smart-alerts"] }),
  });

  // Retry job action
  const retryJob = useMutation({
    mutationFn: (jobId: string) => 
      apiRequest("POST", "/api/chat/actions/retry-job", { jobId }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["/api/jobs"] }),
  });

  // Retry all failed jobs
  const retryAllFailed = useMutation({
    mutationFn: () => apiRequest("POST", "/api/chat/actions/retry-all-failed", {}),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["/api/jobs"] }),
  });

  // File analysis handler
  const handleFileAnalysis = async (file: File) => {
    setIsAnalyzing(true);
    setFileAnalysis(null);
    
    try {
      const formData = new FormData();
      formData.append("file", file);
      
      const response = await fetch("/api/analyze-file", {
        method: "POST",
        headers: { "X-Requested-With": "XMLHttpRequest" },
        body: formData,
        credentials: "include",
      });
      
      if (!response.ok) {
        throw new Error("Failed to analyze file");
      }
      
      const analysis = await response.json();
      setFileAnalysis(analysis);
      
      // Add analysis as an assistant message
      const analysisMessage: Message = {
        id: Date.now().toString(),
        role: "assistant",
        content: `## File Analysis: ${analysis.fileName}

**Complexity Score:** ${analysis.complexityScore}/100 (${analysis.complexityLevel})
**Estimated Conversion Time:** ${analysis.estimatedConversionTime}

### Risk Factors
${analysis.riskFactors.length > 0 
  ? analysis.riskFactors.map((r: { factor: string; severity: string; description: string }) => `- **${r.factor}** (${r.severity}): ${r.description}`).join('\n')
  : "- No significant risk factors identified"}

### Recommendations
${analysis.recommendations.map((r: string) => `- ${r}`).join('\n')}

Ready to convert this file? Go to [/upload](/upload) to start the conversion.`,
        suggestions: ["Start the conversion now", "Analyze another file", "What are the common conversion issues?"]
      };
      
      setMessages(prev => [...prev, analysisMessage]);
    } catch (error) {
      console.error("File analysis error:", error);
      const errorMessage: Message = {
        id: Date.now().toString(),
        role: "assistant",
        content: "I couldn't analyze that file. Please make sure it's a valid Qlik file (QVD, QVW, or QVF) and try again."
      };
      setMessages(prev => [...prev, errorMessage]);
    } finally {
      setIsAnalyzing(false);
      setIsDragOver(false);
    }
  };

  // Drag and drop handlers
  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOver(true);
  }, []);

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOver(false);
  }, []);

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    
    const files = Array.from(e.dataTransfer.files);
    const validExtensions = [".qvd", ".qvw", ".qvf"];
    const validFile = files.find(f => {
      const ext = f.name.toLowerCase().substring(f.name.lastIndexOf("."));
      return validExtensions.includes(ext);
    });
    
    if (validFile) {
      handleFileAnalysis(validFile);
    } else {
      setIsDragOver(false);
      const errorMessage: Message = {
        id: Date.now().toString(),
        role: "assistant",
        content: "Please drop a valid Qlik file (QVD, QVW, or QVF) for analysis."
      };
      setMessages(prev => [...prev, errorMessage]);
    }
  }, []);

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      handleFileAnalysis(file);
    }
    // Reset file input
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  // Initialize speech recognition
  useEffect(() => {
    if ('webkitSpeechRecognition' in window || 'SpeechRecognition' in window) {
      const win = window as unknown as Record<string, unknown>;
      const Ctor = (win.SpeechRecognition || win.webkitSpeechRecognition) as (new () => { continuous: boolean; interimResults: boolean; lang: string; onresult: ((e: { results: ArrayLike<{ 0: { transcript: string } }> }) => void) | null; onend: (() => void) | null; onerror: (() => void) | null; start: () => void; stop: () => void }) | undefined;
      if (!Ctor) return;
      const recognition = new Ctor();
      recognitionRef.current = recognition;
      recognition.continuous = false;
      recognition.interimResults = true;
      recognition.lang = 'en-US';

      recognition.onresult = (event: { results: ArrayLike<{ 0: { transcript: string } }> }) => {
        const transcript = Array.from(event.results)
          .map((result: { 0: { transcript: string } }) => result[0].transcript)
          .join('');
        setInput(transcript);
      };

      recognition.onend = () => {
        setIsListening(false);
      };

      recognition.onerror = () => {
        setIsListening(false);
      };
    }
  }, []);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages]);

  const toggleVoiceInput = useCallback(() => {
    if (!recognitionRef.current) return;
    
    if (isListening) {
      recognitionRef.current.stop();
      setIsListening(false);
    } else {
      recognitionRef.current.start();
      setIsListening(true);
    }
  }, [isListening]);

  const handleCopy = async (content: string, id: string) => {
    try {
      await navigator.clipboard.writeText(content);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 2000);
    } catch (err) {
      console.error("Failed to copy:", err);
    }
  };

  const handleFeedback = async (messageId: string, feedback: "up" | "down") => {
    setMessages(prev => prev.map(m => 
      m.id === messageId ? { ...m, feedback } : m
    ));
    // Save feedback to server if we have a conversation
    if (currentConversationId) {
      try {
        await apiRequest("PATCH", `/api/chat/messages/${messageId}/feedback`, {
          rating: feedback === "up" ? 1 : -1
        });
      } catch (e) {
        // Silent fail for feedback
      }
    }
  };

  const handleSend = async () => {
    if (!input.trim() || isLoading) return;

    // Create conversation if needed
    let convId = currentConversationId;
    if (!convId) {
      try {
        const conv = await createConversation.mutateAsync({ 
          title: input.slice(0, 50) 
        });
        convId = conv.id;
        setCurrentConversationId(conv.id);
      } catch (e) {
        // Continue without persistence
      }
    }
    
    const userMessage: Message = {
      id: Date.now().toString(),
      role: "user",
      content: input.trim()
    };
    
    const assistantMessageId = (Date.now() + 1).toString();
    const assistantMessage: Message = {
      id: assistantMessageId,
      role: "assistant",
      content: "",
      isStreaming: true
    };
    
    setMessages(prev => [...prev, userMessage, assistantMessage]);
    setInput("");
    setIsLoading(true);

    // Save user message to conversation
    if (convId) {
      saveMessage.mutate({ 
        conversationId: convId, 
        message: { role: "user", content: userMessage.content } 
      });
    }

    try {
      const history = messages.slice(1).map(m => ({
        role: m.role,
        content: m.content
      }));

      const response = await fetch("/api/ai/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest" },
        body: JSON.stringify({
          message: userMessage.content,
          history
        }),
        credentials: "include",
      });

      if (!response.ok) {
        let code: string | undefined;
        try {
          const errBody = await response.clone().json();
          code = errBody?.code;
        } catch {
          /* ignore */
        }
        if (code === "AI_NOT_CONFIGURED") {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantMessageId
                ? { ...m, content: AI_NOT_CONFIGURED_MESSAGE.content, isStreaming: false }
                : m,
            ),
          );
          setIsLoading(false);
          return;
        }
        throw new Error("Failed to get response");
      }

      const reader = response.body?.getReader();
      const decoder = new TextDecoder();
      let fullContent = "";
      let suggestions: string[] = [];

      while (reader) {
        const { done, value } = await reader.read();
        if (done) break;

        const chunk = decoder.decode(value);
        const lines = chunk.split("\n");

        for (const line of lines) {
          if (line.startsWith("data: ")) {
            try {
              const data = JSON.parse(line.slice(6));
              if (data.content) {
                fullContent += data.content;
                const displayContent = fullContent.replace(/---SUGGESTIONS---[\s\S]*?---END---/g, '').replace(/---SUGGESTIONS---[\s\S]*/g, '').trim();
                setMessages(prev => prev.map(m => 
                  m.id === assistantMessageId 
                    ? { ...m, content: displayContent }
                    : m
                ));
              }
              if (data.done) {
                if (data.suggestions && Array.isArray(data.suggestions)) {
                  suggestions = data.suggestions;
                }
                const finalContent = data.fullResponse || fullContent.replace(/---SUGGESTIONS---[\s\S]*?---END---/g, '').trim();
                setMessages(prev => prev.map(m => 
                  m.id === assistantMessageId 
                    ? { ...m, content: finalContent, isStreaming: false, suggestions }
                    : m
                ));
                
                // Save assistant message
                if (convId) {
                  saveMessage.mutate({ 
                    conversationId: convId, 
                    message: { role: "assistant", content: finalContent, suggestions } 
                  });
                }
              }
            } catch (e) {
              // Skip invalid JSON
            }
          }
        }
      }
    } catch (error) {
      console.error("Chat error:", error);
      setMessages(prev => prev.map(m => 
        m.id === assistantMessageId 
          ? { ...m, content: "Sorry, I encountered an error. Please try again.", isStreaming: false }
          : m
      ));
    } finally {
      setIsLoading(false);
    }
  };

  const handleQuickAction = (question: string) => {
    setInput(question);
    setTimeout(() => {
      handleSend();
    }, 100);
  };

  const handleSuggestionClick = (suggestion: string) => {
    setInput(suggestion);
    setTimeout(() => {
      handleSend();
    }, 100);
  };

  const handleReset = () => {
    setMessages([WELCOME_MESSAGE]);
    setCurrentConversationId(null);
  };

  const loadConversation = async (conversationId: string) => {
    try {
      const response = await fetch(`/api/chat/conversations/${conversationId}/messages`);
      const msgs = await response.json();
      if (msgs && msgs.length > 0) {
        setMessages([
          WELCOME_MESSAGE,
          ...msgs.map((m: { id: string; role: "user" | "assistant"; content: string; suggestions?: string[] }) => ({
            id: m.id,
            role: m.role,
            content: m.content,
            suggestions: m.suggestions,
          }))
        ]);
        setCurrentConversationId(conversationId);
        setActiveTab("chat");
      }
    } catch (e) {
      console.error("Failed to load conversation:", e);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const LinkRenderer = ({ href, children }: { href?: string; children?: React.ReactNode }) => {
    if (href && platformRoutes[href]) {
      return (
        <button
          onClick={() => {
            navigate(href);
            setIsOpen(false);
          }}
          className="text-foreground font-medium underline underline-offset-2"
          data-testid={`link-${href.replace('/', '')}`}
        >
          {children}
        </button>
      );
    }
    const linkId = href ? href.replace(/[^a-zA-Z0-9]/g, '-').slice(0, 20) : 'unknown';
    return <a href={href} target="_blank" rel="noopener noreferrer" className="text-foreground font-medium underline underline-offset-2" data-testid={`link-external-${linkId}`}>{children}</a>;
  };

  const processContent = (content: string) => {
    let processed = content;
    Object.keys(platformRoutes).forEach(route => {
      const regex = new RegExp(`(?<![\\[\\(])${route.replace('/', '\\/')}(?![\\]\\)])`, 'g');
      processed = processed.replace(regex, `[${route}](${route})`);
    });
    return processed;
  };

  const getSeverityIcon = (severity: string) => {
    switch (severity) {
      case "critical": return <AlertCircle className="h-4 w-4 text-destructive" />;
      case "warning": return <AlertTriangle className="h-4 w-4 text-yellow-500" />;
      default: return <Bell className="h-4 w-4 text-blue-500" />;
    }
  };

  const content = (
    <>
      {!isOpen && (
        <Button
          size="lg"
          className="rounded-full shadow-lg bg-gradient-to-r from-primary to-blue-600 focus:ring-2 focus:ring-primary focus:ring-offset-2 min-h-[48px] min-w-[48px]"
          style={{
            position: 'fixed',
            bottom: '16px',
            right: '16px',
            zIndex: 9999,
          }}
          onClick={() => setIsOpen(true)}
          data-testid="button-floating-ai"
          aria-label="Open AI Migration Assistant"
        >
          <Bot className="h-5 w-5" aria-hidden="true" />
          {activeAlertCount > 0 && (
            <span className="absolute -top-1 -right-1 flex h-5 w-5 items-center justify-center rounded-full bg-destructive text-xs text-destructive-foreground">
              {activeAlertCount}
            </span>
          )}
        </Button>
      )}

      {isOpen && (
        <Card 
          className={`shadow-2xl border-2 overflow-hidden flex flex-col fixed ${
            isFullScreen 
              ? "inset-0 w-screen h-screen rounded-none" 
              : "inset-0 sm:inset-auto sm:bottom-4 sm:right-4 w-full h-[100dvh] sm:w-[420px] sm:h-[600px] sm:rounded-lg rounded-none"
          }`}
          style={{
            zIndex: 9999,
            paddingBottom: 'env(safe-area-inset-bottom)',
          }}
        >
          <CardHeader className="flex flex-row items-center justify-between gap-2 py-3 px-4 border-b bg-gradient-to-r from-primary/10 to-blue-600/10">
            <div className="flex items-center gap-2">
              <div className="p-1.5 rounded-full bg-gradient-to-r from-primary to-blue-600">
                <Bot className="h-4 w-4 text-white" />
              </div>
              <CardTitle className="text-base">VizShift Assistant</CardTitle>
              {activeAlertCount > 0 && (
                <Badge variant="destructive" className="text-xs">
                  {activeAlertCount} alert{activeAlertCount > 1 ? 's' : ''}
                </Badge>
              )}
            </div>
            <div className="flex items-center gap-1">
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    size="icon"
                    variant="ghost"
                    onClick={handleReset}
                    data-testid="button-reset-chat"
                  >
                    <RotateCcw className="h-4 w-4" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>New conversation</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    size="icon"
                    variant="ghost"
                    onClick={() => setIsFullScreen(!isFullScreen)}
                    className="hidden sm:flex"
                    data-testid="button-fullscreen-toggle"
                    aria-label={isFullScreen ? "Exit full screen" : "Full screen"}
                  >
                    {isFullScreen ? (
                      <Minimize2 className="h-4 w-4" />
                    ) : (
                      <Maximize2 className="h-4 w-4" />
                    )}
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{isFullScreen ? "Exit full screen" : "Full screen"}</TooltipContent>
              </Tooltip>
              <Button
                size="icon"
                variant="ghost"
                onClick={() => setIsOpen(false)}
                data-testid="button-close-chat"
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
          </CardHeader>

          <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as typeof activeTab)} className="flex-1 flex flex-col min-h-0">
            <TabsList className="grid w-full grid-cols-3 px-2 pt-2">
              <TabsTrigger value="chat" className="text-xs" data-testid="tab-chat">
                <MessageCircle className="h-3 w-3 mr-1" />
                Chat
              </TabsTrigger>
              <TabsTrigger value="history" className="text-xs" data-testid="tab-history">
                <History className="h-3 w-3 mr-1" />
                History
              </TabsTrigger>
              <TabsTrigger value="alerts" className="text-xs relative" data-testid="tab-alerts">
                <Bell className="h-3 w-3 mr-1" />
                Alerts
                {activeAlertCount > 0 && (
                  <span className="ml-1 flex h-4 w-4 items-center justify-center rounded-full bg-destructive text-[10px] text-destructive-foreground">
                    {activeAlertCount}
                  </span>
                )}
              </TabsTrigger>
            </TabsList>

            <TabsContent 
              value="chat" 
              className="flex-1 flex flex-col mt-0 overflow-hidden relative min-h-0"
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
            >
              {/* Drag overlay */}
              {isDragOver && (
                <div className="absolute inset-0 z-50 flex items-center justify-center bg-primary/10 backdrop-blur-sm border-2 border-dashed border-primary rounded-lg">
                  <div className="text-center p-6">
                    <FileUp className="h-10 w-10 mx-auto text-primary mb-2" />
                    <p className="font-medium text-primary">Drop file to analyze</p>
                    <p className="text-xs text-muted-foreground mt-1">QVD, QVW, QVF</p>
                  </div>
                </div>
              )}

              {/* Analyzing overlay */}
              {isAnalyzing && (
                <div className="absolute inset-0 z-50 flex items-center justify-center bg-background/80 backdrop-blur-sm">
                  <div className="text-center p-6">
                    <Loader2 className="h-8 w-8 mx-auto animate-spin text-primary mb-2" />
                    <p className="font-medium">Analyzing file...</p>
                    <p className="text-xs text-muted-foreground mt-1">Calculating complexity and recommendations</p>
                  </div>
                </div>
              )}

              {/* Hidden file input */}
              <input
                type="file"
                ref={fileInputRef}
                className="hidden"
                accept=".qvd,.qvw,.qvf"
                onChange={handleFileInputChange}
                data-testid="input-file-analysis"
              />

              {/* Context chips */}
              {stats && (
                <div className="flex items-center gap-1.5 px-3 py-2 border-b bg-muted/30 overflow-x-auto">
                  <Badge variant="outline" className="text-xs shrink-0 bg-green-500/10 text-green-700 dark:text-green-400 border-green-500/30" data-testid="context-chip-completed">
                    <CheckCircle className="h-3 w-3 mr-1" />
                    {stats.completedJobs} done
                  </Badge>
                  <Badge variant="outline" className="text-xs shrink-0 bg-blue-500/10 text-blue-700 dark:text-blue-400 border-blue-500/30" data-testid="context-chip-pending">
                    <Clock className="h-3 w-3 mr-1" />
                    {stats.pendingJobs} pending
                  </Badge>
                  {stats.failedJobs > 0 && (
                    <Badge variant="outline" className="text-xs shrink-0 bg-red-500/10 text-red-700 dark:text-red-400 border-red-500/30" data-testid="context-chip-failed">
                      <AlertCircle className="h-3 w-3 mr-1" />
                      {stats.failedJobs} failed
                    </Badge>
                  )}
                  <Badge variant="outline" className="text-xs shrink-0" data-testid="context-chip-rate">
                    <TrendingUp className="h-3 w-3 mr-1" />
                    {stats.successRate}%
                  </Badge>
                </div>
              )}
            
              <ScrollArea className="flex-1 min-h-0 h-full overflow-y-auto" ref={scrollRef}>
                <div className="space-y-4 px-4 py-3 pb-6">
                  {messages.map((msg) => (
                    <div
                      key={msg.id}
                      className={`flex ${msg.role === "user" ? "justify-end" : "justify-start"}`}
                    >
                      <div
                        className={`max-w-[85%] rounded-lg px-3 py-2 ${
                          msg.role === "user"
                            ? "bg-primary text-primary-foreground"
                            : "bg-muted"
                        }`}
                        data-testid={`message-${msg.role}-${msg.id}`}
                      >
                        {msg.role === "assistant" ? (
                          <div className="prose prose-sm dark:prose-invert max-w-none text-sm">
                            <ReactMarkdown
                              components={{
                                a: LinkRenderer as React.ComponentType<React.AnchorHTMLAttributes<HTMLAnchorElement>>,
                                p: ({ children }) => <p className="mb-2 last:mb-0">{children}</p>,
                                ul: ({ children }) => <ul className="list-disc pl-4 mb-2">{children}</ul>,
                                ol: ({ children }) => <ol className="list-decimal pl-4 mb-2">{children}</ol>,
                                li: ({ children }) => <li className="mb-1">{children}</li>,
                                strong: ({ children }) => <strong className="font-semibold">{children}</strong>,
                                code: ({ children }) => <code className="bg-background/50 px-1 py-0.5 rounded text-xs">{children}</code>,
                              }}
                            >
                              {processContent(msg.content)}
                            </ReactMarkdown>
                            {msg.isStreaming && (
                              <span className="inline-block w-2 h-4 bg-foreground/50 animate-pulse ml-0.5" />
                            )}
                          </div>
                        ) : (
                          <p className="text-sm">{msg.content}</p>
                        )}

                        {/* Message action buttons */}
                        {msg.role === "assistant" && !msg.isStreaming && msg.id !== "welcome" && (
                          <div className="flex items-center gap-1 mt-2 pt-2 border-t border-border/50">
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button
                                  size="icon"
                                  variant="ghost"
                                  onClick={() => handleCopy(msg.content, msg.id)}
                                  data-testid={`button-copy-message-${msg.id}`}
                                >
                                  {copiedId === msg.id ? (
                                    <Check className="h-3 w-3 text-green-500" />
                                  ) : (
                                    <Copy className="h-3 w-3" />
                                  )}
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent>Copy</TooltipContent>
                            </Tooltip>
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button
                                  size="icon"
                                  variant="ghost"
                                  onClick={() => handleFeedback(msg.id, "up")}
                                  data-testid={`button-feedback-up-${msg.id}`}
                                >
                                  <ThumbsUp className={`h-3 w-3 ${msg.feedback === "up" ? "text-green-500 fill-green-500" : ""}`} />
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent>Helpful</TooltipContent>
                            </Tooltip>
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button
                                  size="icon"
                                  variant="ghost"
                                  onClick={() => handleFeedback(msg.id, "down")}
                                  data-testid={`button-feedback-down-${msg.id}`}
                                >
                                  <ThumbsDown className={`h-3 w-3 ${msg.feedback === "down" ? "text-red-500 fill-red-500" : ""}`} />
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent>Not helpful</TooltipContent>
                            </Tooltip>
                          </div>
                        )}

                        {/* Suggested follow-ups */}
                        {msg.role === "assistant" && !msg.isStreaming && msg.suggestions && msg.suggestions.length > 0 && (
                          <div className="mt-3 space-y-1.5">
                            <div className="text-xs text-muted-foreground ml-1">Suggested follow-ups:</div>
                            {msg.suggestions.map((suggestion, idx) => (
                              <Button
                                key={idx}
                                variant="ghost"
                                size="sm"
                                onClick={() => handleSuggestionClick(suggestion)}
                                disabled={isLoading}
                                className="w-full justify-start text-left"
                                data-testid={`suggestion-${msg.id}-${idx}`}
                              >
                                <ArrowRight className="h-3 w-3 shrink-0 text-muted-foreground mr-2" />
                                <span className="line-clamp-2 text-xs">{suggestion}</span>
                              </Button>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </ScrollArea>
            
              {messages.length === 1 && (
                <div className="px-4 pb-2">
                  <div className="text-xs text-muted-foreground mb-2">Quick questions:</div>
                  <div className="grid grid-cols-2 gap-2">
                    {quickActions.map((action, i) => (
                      <Button
                        key={i}
                        variant="outline"
                        size="sm"
                        className="justify-start text-left"
                        onClick={() => handleQuickAction(action.label)}
                        disabled={isLoading}
                        data-testid={`quick-action-${i}`}
                      >
                        <action.Icon className="h-3 w-3 mr-1.5 shrink-0" />
                        <span className="text-xs truncate">{action.label}</span>
                      </Button>
                    ))}
                  </div>
                </div>
              )}
            
              <div className="p-3 border-t bg-background">
                <div className="flex gap-2 items-end">
                  <Textarea
                    ref={textareaRef}
                    placeholder={
                      aiConfigured
                        ? "Ask about your migration..."
                        : "AI Assistant disabled — connect your OpenAI key to enable"
                    }
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    onKeyDown={handleKeyDown}
                    className="min-h-[44px] max-h-[120px] resize-none text-sm"
                    rows={1}
                    disabled={isLoading || !aiConfigured}
                    data-testid="input-chat-message"
                  />
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        size="icon"
                        variant="outline"
                        onClick={() => fileInputRef.current?.click()}
                        disabled={isLoading || isAnalyzing}
                        data-testid="button-analyze-file"
                      >
                        <FileUp className="h-4 w-4" />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>Analyze file</TooltipContent>
                  </Tooltip>
                  {recognitionRef.current && (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          size="icon"
                          variant={isListening ? "default" : "outline"}
                          onClick={toggleVoiceInput}
                          disabled={isLoading}
                          data-testid="button-voice-input"
                        >
                          {isListening ? (
                            <MicOff className="h-4 w-4" />
                          ) : (
                            <Mic className="h-4 w-4" />
                          )}
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>{isListening ? "Stop listening" : "Voice input"}</TooltipContent>
                    </Tooltip>
                  )}
                  <Button
                    size="icon"
                    onClick={handleSend}
                    disabled={!input.trim() || isLoading || !aiConfigured}
                    data-testid="button-send-message"
                  >
                    {isLoading ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Send className="h-4 w-4" />
                    )}
                  </Button>
                </div>
              </div>
            </TabsContent>

            <TabsContent value="history" className="flex-1 flex flex-col mt-0 overflow-hidden min-h-0">
              <ScrollArea className="flex-1">
                <div className="p-3 space-y-2">
                  {conversations.length === 0 ? (
                    <div className="text-center py-8 text-muted-foreground text-sm">
                      <History className="h-8 w-8 mx-auto mb-2 opacity-50" />
                      <p>No conversation history yet</p>
                      <p className="text-xs mt-1">Your conversations will appear here</p>
                    </div>
                  ) : (
                    conversations.map((conv) => (
                      <Button
                        key={conv.id}
                        variant="ghost"
                        className="w-full justify-start text-left"
                        onClick={() => loadConversation(conv.id)}
                        data-testid={`history-item-${conv.id}`}
                      >
                        <MessageCircle className="h-4 w-4 mr-2 shrink-0" />
                        <div className="flex-1 min-w-0">
                          <p className="text-sm truncate">{conv.title || "Untitled conversation"}</p>
                          <p className="text-xs text-muted-foreground">
                            {conv.messageCount} messages
                          </p>
                        </div>
                        <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                      </Button>
                    ))
                  )}
                </div>
              </ScrollArea>
            </TabsContent>

            <TabsContent value="alerts" className="flex-1 flex flex-col mt-0 overflow-hidden min-h-0">
              <ScrollArea className="flex-1">
                <div className="p-3 space-y-2">
                  {alerts.length === 0 ? (
                    <div className="text-center py-8 text-muted-foreground text-sm">
                      <Bell className="h-8 w-8 mx-auto mb-2 opacity-50" />
                      <p>No active alerts</p>
                      <p className="text-xs mt-1">You're all caught up!</p>
                    </div>
                  ) : (
                    alerts.filter(a => a.status === "active").map((alert) => (
                      <Card key={alert.id} className="p-3" data-testid={`alert-item-${alert.id}`}>
                        <div className="flex items-start gap-2">
                          {getSeverityIcon(alert.severity)}
                          <div className="flex-1 min-w-0">
                            <p className="text-sm font-medium">{alert.title}</p>
                            <p className="text-xs text-muted-foreground mt-0.5 line-clamp-2">
                              {alert.message}
                            </p>
                            <div className="flex items-center gap-2 mt-2">
                              {alert.actionUrl && (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => {
                                    navigate(alert.actionUrl!);
                                    setIsOpen(false);
                                  }}
                                  data-testid={`alert-action-${alert.id}`}
                                >
                                  {alert.actionLabel || "View"}
                                </Button>
                              )}
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => acknowledgeAlert.mutate(alert.id)}
                                data-testid={`alert-dismiss-${alert.id}`}
                              >
                                Dismiss
                              </Button>
                            </div>
                          </div>
                        </div>
                      </Card>
                    ))
                  )}
                  
                  {/* Quick action to retry all failed */}
                  {stats && stats.failedJobs > 0 && (
                    <div className="pt-2 border-t mt-4">
                      <Button
                        className="w-full"
                        variant="outline"
                        onClick={() => retryAllFailed.mutate()}
                        disabled={retryAllFailed.isPending}
                        data-testid="button-retry-all-failed"
                      >
                        {retryAllFailed.isPending ? (
                          <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                        ) : (
                          <RefreshCw className="h-4 w-4 mr-2" />
                        )}
                        Retry all {stats.failedJobs} failed jobs
                      </Button>
                    </div>
                  )}
                </div>
              </ScrollArea>
            </TabsContent>
          </Tabs>
        </Card>
      )}
    </>
  );

  return createPortal(content, document.body);
}

import { useState, useRef, useEffect } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useDemoMode } from "@/contexts/DemoModeContext";
import { apiRequest } from "@/lib/queryClient";
import type { AiAssistantSuggestion } from "@shared/analytics";
import {
  Bot,
  Send,
  Sparkles,
  MessageSquare,
  Lightbulb,
  AlertTriangle,
  CheckCircle,
  FileQuestion,
  Zap,
  Database,
  Code2,
  BarChart3,
  Shield,
  Clock,
  RefreshCw,
  ThumbsUp,
  ThumbsDown,
  Copy,
  RotateCcw,
} from "lucide-react";

interface Message {
  id: string;
  role: "user" | "assistant";
  content: string;
  timestamp: Date;
  suggestions?: string[];
  analysis?: {
    type: "recommendation" | "warning" | "success" | "info";
    title: string;
    details: string[];
  };
}

const suggestedQuestions = [
  "How do I convert Qlik expressions to DAX?",
  "What's the best approach for migrating 500+ dashboards?",
  "How do I handle Section Access in Power BI?",
  "What are common pitfalls in Qlik to Power BI migration?",
  "How long will my migration take?",
  "How do I preserve data lineage during migration?",
  "What's the difference between QVD and Power BI datasets?",
  "How do I handle incremental refresh in Power BI?",
];

const quickActions = [
  { icon: Database, label: "Analyze Data Model", description: "Get recommendations for your data model" },
  { icon: Code2, label: "Expression Review", description: "Check Qlik expressions for conversion issues" },
  { icon: BarChart3, label: "Complexity Assessment", description: "Estimate migration complexity" },
  { icon: Shield, label: "Security Audit", description: "Review RLS and security requirements" },
];

function seededRandom(seed: number) {
  const x = Math.sin(seed) * 10000;
  return x - Math.floor(x);
}

const demoResponses: Record<string, Message["analysis"]> = {
  "expression": {
    type: "recommendation",
    title: "Expression Conversion Analysis",
    details: [
      "Found 847 Qlik expressions across your applications",
      "723 (85%) can be automatically converted to DAX",
      "89 (11%) require manual review due to complex aggregations",
      "35 (4%) use Qlik-specific functions with no DAX equivalent",
      "Recommendation: Use CALCULATE() with filter context for Set Analysis",
      "Tip: Replace Qlik's Aggr() with DAX SUMMARIZE() or calculated tables",
    ],
  },
  "dashboard": {
    type: "info",
    title: "Large-Scale Migration Strategy",
    details: [
      "For 500+ dashboards, we recommend a phased approach:",
      "Phase 1: Rationalization - Identify active vs dormant dashboards",
      "Phase 2: Prioritization - Tier by business criticality (Migrate/Consolidate/Retire)",
      "Phase 3: Pilot - Convert 10-20 representative dashboards first",
      "Phase 4: Batch Processing - Use automation for remaining dashboards",
      "Phase 5: Validation - Run parallel systems for 2-4 weeks",
      "Estimated timeline: 6-9 months for 500 dashboards with 70% automation",
    ],
  },
  "section": {
    type: "warning",
    title: "Section Access to RLS Conversion",
    details: [
      "Section Access requires careful migration to Power BI RLS:",
      "WARNING: Power BI RLS works differently than Qlik Section Access",
      "Power BI RLS is role-based, not user/data reduction based",
      "Create security roles in Power BI Desktop with DAX filter expressions",
      "Map Qlik reduction fields to Power BI RLS filter conditions",
      "Test thoroughly: RLS gaps can expose sensitive data",
      "Consider: Azure AD groups for easier role management",
    ],
  },
  "pitfall": {
    type: "warning",
    title: "Common Migration Pitfalls to Avoid",
    details: [
      "1. Underestimating Set Analysis complexity - plan for 30% manual work",
      "2. Ignoring data model differences - Power BI prefers star schemas",
      "3. Direct port mentality - redesign for Power BI best practices",
      "4. Skipping user training - Power BI UX differs significantly",
      "5. Not validating calculations - always compare results side-by-side",
      "6. Overlooking refresh schedules - plan capacity and timing",
      "7. Forgetting mobile considerations - design for all devices",
    ],
  },
  "time": {
    type: "success",
    title: "Migration Timeline Estimate",
    details: [
      "Based on your environment analysis:",
      "Total Applications: 127 Qlik apps identified",
      "Complexity Distribution: 45% Simple, 35% Medium, 20% Complex",
      "Estimated Manual Effort: 2,340 hours (with 70% automation)",
      "Recommended Team Size: 4 developers + 1 PM",
      "Projected Timeline: 4-5 months to production",
      "Cost Savings vs Manual: $185,000 (62% reduction)",
    ],
  },
  "lineage": {
    type: "info",
    title: "Data Lineage Preservation",
    details: [
      "VizShift automatically preserves data lineage during migration:",
      "Source-to-report mapping is maintained in the Summary Runbook",
      "ETL transformations are converted to dbt with lineage graphs",
      "Field-level lineage tracked from source tables to visuals",
      "Recommendation: Use our dbt Lineage Viewer for visualization",
      "Power BI Lineage View shows dataset-to-report connections",
      "Export lineage documentation for compliance requirements",
    ],
  },
  "qvd": {
    type: "info",
    title: "QVD to Power BI Dataset Comparison",
    details: [
      "QVD Files vs Power BI Datasets - Key Differences:",
      "Storage: QVD is columnar/compressed, Power BI uses VertiPaq",
      "Refresh: QVD requires explicit reload, Power BI supports scheduled/incremental",
      "Size: Power BI Pro has 1GB limit, Premium up to 400GB",
      "Sharing: QVD requires Qlik license, Power BI supports broader sharing",
      "Recommendation: Convert QVD extracts to Power BI dataflows",
      "Tip: Use incremental refresh for large datasets in Power BI",
    ],
  },
  "incremental": {
    type: "recommendation",
    title: "Incremental Refresh Best Practices",
    details: [
      "Setting up Incremental Refresh in Power BI:",
      "1. Create RangeStart and RangeEnd parameters (DateTime type)",
      "2. Filter your date column using these parameters",
      "3. Define refresh policy: how much to refresh vs. archive",
      "4. Premium: Up to 10 years of data with real-time updates",
      "5. Pro: Limited to 3-hour refresh intervals",
      "Recommendation: Start with 2 years refresh, 5 years archive",
      "Warning: Test with subset before applying to production",
    ],
  },
};

function getAIResponse(question: string): Message {
  const lowerQuestion = question.toLowerCase();
  let analysis: Message["analysis"] | undefined;
  let content = "";

  if (lowerQuestion.includes("expression") || lowerQuestion.includes("dax")) {
    analysis = demoResponses["expression"];
    content = "I've analyzed your environment for expression conversion requirements. Here's what I found:";
  } else if (lowerQuestion.includes("500") || lowerQuestion.includes("dashboard") || lowerQuestion.includes("large")) {
    analysis = demoResponses["dashboard"];
    content = "Great question about large-scale migrations. Here's my recommended approach:";
  } else if (lowerQuestion.includes("section access") || lowerQuestion.includes("rls") || lowerQuestion.includes("security")) {
    analysis = demoResponses["section"];
    content = "Security migration is critical. Here's what you need to know about Section Access to RLS conversion:";
  } else if (lowerQuestion.includes("pitfall") || lowerQuestion.includes("mistake") || lowerQuestion.includes("avoid")) {
    analysis = demoResponses["pitfall"];
    content = "I've compiled the most common migration pitfalls based on 100+ enterprise migrations:";
  } else if (lowerQuestion.includes("time") || lowerQuestion.includes("long") || lowerQuestion.includes("timeline")) {
    analysis = demoResponses["time"];
    content = "Based on your uploaded applications and complexity analysis:";
  } else if (lowerQuestion.includes("lineage") || lowerQuestion.includes("tracking")) {
    analysis = demoResponses["lineage"];
    content = "Data lineage is essential for compliance and understanding. Here's how VizShift handles it:";
  } else if (lowerQuestion.includes("qvd") || lowerQuestion.includes("dataset")) {
    analysis = demoResponses["qvd"];
    content = "Understanding the differences between QVD and Power BI datasets is important:";
  } else if (lowerQuestion.includes("incremental") || lowerQuestion.includes("refresh")) {
    analysis = demoResponses["incremental"];
    content = "Incremental refresh is a powerful feature in Power BI. Here's how to set it up:";
  } else {
    content = "I understand you're asking about migration. Let me provide some general guidance:\n\n" +
      "VizShift can help you with:\n" +
      "• Automated expression conversion (Qlik to DAX)\n" +
      "• Data model analysis and optimization\n" +
      "• Security and RLS migration\n" +
      "• Batch processing for large migrations\n" +
      "• Comprehensive documentation and runbooks\n\n" +
      "Could you provide more details about your specific migration challenge? " +
      "For example, are you dealing with complex expressions, data model issues, or security requirements?";
  }

  return {
    id: Date.now().toString(),
    role: "assistant",
    content,
    timestamp: new Date(),
    analysis,
    suggestions: [
      "Tell me about your data model",
      "How do I validate conversions?",
      "What about performance optimization?",
    ],
  };
}

export default function AiAssistant() {
  const { isDemoMode } = useDemoMode();
  const [messages, setMessages] = useState<Message[]>([]);
  const [inputValue, setInputValue] = useState("");
  const [isTyping, setIsTyping] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages]);

  useEffect(() => {
    if (isDemoMode && messages.length === 0) {
      setMessages([
        {
          id: "welcome",
          role: "assistant",
          content: "Hello! I'm your AI Migration Assistant. I can help you with Qlik to Power BI migration questions, analyze your applications, and provide best practice recommendations. What would you like to know?",
          timestamp: new Date(),
          suggestions: suggestedQuestions.slice(0, 4),
        },
      ]);
    }
  }, [isDemoMode]);

  const handleSend = async () => {
    if (!inputValue.trim()) return;

    const question = inputValue;
    const userMessage: Message = {
      id: Date.now().toString(),
      role: "user",
      content: question,
      timestamp: new Date(),
    };

    setMessages((prev) => [...prev, userMessage]);
    setInputValue("");
    setIsTyping(true);

    try {
      const res = await apiRequest("POST", "/api/analytics/ai-assistant", { question });
      const data = (await res.json()) as AiAssistantSuggestion;
      const assistantMessage: Message = {
        id: (Date.now() + 1).toString(),
        role: "assistant",
        content: data.details[0] ?? data.title,
        timestamp: new Date(),
        analysis: { type: data.type, title: data.title, details: data.details },
        suggestions: data.followUpQuestions,
      };
      setMessages((prev) => [...prev, assistantMessage]);
    } catch (err) {
      const fallback = getAIResponse(question);
      setMessages((prev) => [...prev, fallback]);
    } finally {
      setIsTyping(false);
    }
  };

  const handleSuggestionClick = (suggestion: string) => {
    setInputValue(suggestion);
  };

  const handleQuickAction = (action: string) => {
    const prompts: Record<string, string> = {
      "Analyze Data Model": "Analyze my Qlik data model and suggest Power BI optimizations",
      "Expression Review": "Review my Qlik expressions for DAX conversion issues",
      "Complexity Assessment": "How long will my migration take?",
      "Security Audit": "How do I handle Section Access in Power BI?",
    };
    setInputValue(prompts[action] || action);
  };

  if (!isDemoMode) {
    return (
      <div className="p-6">
        <Card className="max-w-2xl mx-auto">
          <CardHeader className="text-center">
            <div className="mx-auto w-16 h-16 bg-primary/10 rounded-full flex items-center justify-center mb-4">
              <Bot className="w-8 h-8 text-primary" />
            </div>
            <CardTitle>AI Migration Assistant</CardTitle>
            <CardDescription>
              Enable Demo Mode to interact with the AI Migration Assistant and see sample migration guidance.
            </CardDescription>
          </CardHeader>
          <CardContent className="text-center">
            <p className="text-sm text-muted-foreground mb-4">
              The AI Assistant provides intelligent answers to migration questions, analyzes your applications,
              and offers best practice recommendations based on 100+ enterprise migrations.
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="p-6 h-[calc(100vh-4rem)]">
      <div className="flex items-center gap-3 mb-6">
        <div className="p-2 bg-primary/10 rounded-lg">
          <Bot className="w-6 h-6 text-primary" />
        </div>
        <div>
          <h1 className="text-2xl font-bold">AI Migration Assistant</h1>
          <p className="text-muted-foreground">Intelligent guidance for your Qlik to Power BI migration</p>
        </div>
        <Badge className="ml-auto bg-primary/10 text-primary border-0">
          <Sparkles className="w-3 h-3 mr-1" />
          AI Powered
        </Badge>
      </div>

      <Tabs defaultValue="chat" className="h-[calc(100%-5rem)]">
        <TabsList>
          <TabsTrigger value="chat" data-testid="tab-chat">
            <MessageSquare className="w-4 h-4 mr-2" />
            Chat
          </TabsTrigger>
          <TabsTrigger value="quick-actions" data-testid="tab-quick-actions">
            <Zap className="w-4 h-4 mr-2" />
            Quick Actions
          </TabsTrigger>
          <TabsTrigger value="insights" data-testid="tab-insights">
            <Lightbulb className="w-4 h-4 mr-2" />
            Insights
          </TabsTrigger>
        </TabsList>

        <TabsContent value="chat" className="h-[calc(100%-3rem)] mt-4">
          <div className="grid grid-cols-1 lg:grid-cols-4 gap-4 h-full">
            <Card className="lg:col-span-3 flex flex-col">
              <CardHeader className="pb-3 border-b">
                <div className="flex items-center gap-2">
                  <div className="w-2 h-2 bg-green-500 rounded-full animate-pulse" />
                  <span className="text-sm text-muted-foreground">Assistant Online</span>
                </div>
              </CardHeader>
              <CardContent className="flex-1 p-0 overflow-hidden">
                <ScrollArea className="h-[400px] p-4" ref={scrollRef}>
                  <div className="space-y-4">
                    {messages.map((message) => (
                      <div
                        key={message.id}
                        className={`flex ${message.role === "user" ? "justify-end" : "justify-start"}`}
                      >
                        <div
                          className={`max-w-[80%] rounded-lg p-4 ${
                            message.role === "user"
                              ? "bg-primary text-primary-foreground"
                              : "bg-muted"
                          }`}
                        >
                          <p className="text-sm whitespace-pre-wrap">{message.content}</p>
                          
                          {message.analysis && (
                            <div className={`mt-3 p-3 rounded-md ${
                              message.analysis.type === "warning" ? "bg-yellow-500/10 border border-yellow-500/20" :
                              message.analysis.type === "success" ? "bg-green-500/10 border border-green-500/20" :
                              message.analysis.type === "recommendation" ? "bg-blue-500/10 border border-blue-500/20" :
                              "bg-muted border"
                            }`}>
                              <div className="flex items-center gap-2 mb-2">
                                {message.analysis.type === "warning" && <AlertTriangle className="w-4 h-4 text-yellow-500" />}
                                {message.analysis.type === "success" && <CheckCircle className="w-4 h-4 text-green-500" />}
                                {message.analysis.type === "recommendation" && <Lightbulb className="w-4 h-4 text-blue-500" />}
                                {message.analysis.type === "info" && <FileQuestion className="w-4 h-4 text-muted-foreground" />}
                                <span className="font-medium text-sm">{message.analysis.title}</span>
                              </div>
                              <ul className="space-y-1">
                                {message.analysis.details.map((detail, i) => (
                                  <li key={i} className="text-xs text-muted-foreground">{detail}</li>
                                ))}
                              </ul>
                            </div>
                          )}

                          {message.suggestions && message.suggestions.length > 0 && (
                            <div className="mt-3 flex flex-wrap gap-2">
                              {message.suggestions.map((suggestion, i) => (
                                <Button
                                  key={i}
                                  variant="outline"
                                  size="sm"
                                  className="text-xs h-7"
                                  onClick={() => handleSuggestionClick(suggestion)}
                                  data-testid={`suggestion-${i}`}
                                >
                                  {suggestion}
                                </Button>
                              ))}
                            </div>
                          )}

                          <div className="flex items-center justify-between mt-2 pt-2 border-t border-border/50">
                            <span className="text-xs opacity-60">
                              {message.timestamp.toLocaleTimeString()}
                            </span>
                            {message.role === "assistant" && (
                              <div className="flex items-center gap-1">
                                <Button variant="ghost" size="icon" className="h-6 w-6" data-testid="btn-thumbs-up">
                                  <ThumbsUp className="w-3 h-3" />
                                </Button>
                                <Button variant="ghost" size="icon" className="h-6 w-6" data-testid="btn-thumbs-down">
                                  <ThumbsDown className="w-3 h-3" />
                                </Button>
                                <Button variant="ghost" size="icon" className="h-6 w-6" data-testid="btn-copy">
                                  <Copy className="w-3 h-3" />
                                </Button>
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    ))}
                    {isTyping && (
                      <div className="flex justify-start">
                        <div className="bg-muted rounded-lg p-4">
                          <div className="flex items-center gap-2">
                            <RefreshCw className="w-4 h-4 animate-spin" />
                            <span className="text-sm text-muted-foreground">AI is thinking...</span>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                </ScrollArea>
              </CardContent>
              <div className="p-4 border-t">
                <div className="flex gap-2">
                  <Input
                    placeholder="Ask about your migration..."
                    value={inputValue}
                    onChange={(e) => setInputValue(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && handleSend()}
                    data-testid="input-message"
                  />
                  <Button onClick={handleSend} disabled={!inputValue.trim() || isTyping} data-testid="btn-send">
                    <Send className="w-4 h-4" />
                  </Button>
                </div>
              </div>
            </Card>

            <div className="space-y-4">
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm">Suggested Questions</CardTitle>
                </CardHeader>
                <CardContent className="space-y-2">
                  {suggestedQuestions.slice(0, 5).map((question, i) => (
                    <Button
                      key={i}
                      variant="ghost"
                      size="sm"
                      className="w-full justify-start text-xs h-auto py-2 text-left whitespace-normal"
                      onClick={() => handleSuggestionClick(question)}
                      data-testid={`suggested-question-${i}`}
                    >
                      <FileQuestion className="w-3 h-3 mr-2 shrink-0" />
                      {question}
                    </Button>
                  ))}
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm">Session Stats</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="space-y-2 text-sm">
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Messages</span>
                      <span className="font-medium">{messages.length}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Insights Generated</span>
                      <span className="font-medium">{messages.filter(m => m.analysis).length}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Session Time</span>
                      <span className="font-medium">Active</span>
                    </div>
                  </div>
                </CardContent>
              </Card>
            </div>
          </div>
        </TabsContent>

        <TabsContent value="quick-actions" className="mt-4">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            {quickActions.map((action, i) => (
              <Card key={i} className="cursor-pointer hover-elevate" onClick={() => handleQuickAction(action.label)}>
                <CardHeader>
                  <div className="p-3 bg-primary/10 rounded-lg w-fit mb-2">
                    <action.icon className="w-6 h-6 text-primary" />
                  </div>
                  <CardTitle className="text-lg">{action.label}</CardTitle>
                  <CardDescription>{action.description}</CardDescription>
                </CardHeader>
                <CardContent>
                  <Button variant="outline" className="w-full" data-testid={`quick-action-${i}`}>
                    <Zap className="w-4 h-4 mr-2" />
                    Run Analysis
                  </Button>
                </CardContent>
              </Card>
            ))}
          </div>

          <Card className="mt-6">
            <CardHeader>
              <CardTitle>Batch Analysis</CardTitle>
              <CardDescription>Run multiple analyses at once on your entire environment</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                <div className="p-4 border rounded-lg text-center">
                  <Database className="w-8 h-8 mx-auto mb-2 text-muted-foreground" />
                  <p className="text-2xl font-bold">127</p>
                  <p className="text-xs text-muted-foreground">Apps to Analyze</p>
                </div>
                <div className="p-4 border rounded-lg text-center">
                  <Code2 className="w-8 h-8 mx-auto mb-2 text-muted-foreground" />
                  <p className="text-2xl font-bold">847</p>
                  <p className="text-xs text-muted-foreground">Expressions</p>
                </div>
                <div className="p-4 border rounded-lg text-center">
                  <BarChart3 className="w-8 h-8 mx-auto mb-2 text-muted-foreground" />
                  <p className="text-2xl font-bold">2.3K</p>
                  <p className="text-xs text-muted-foreground">Visualizations</p>
                </div>
                <div className="p-4 border rounded-lg text-center">
                  <Shield className="w-8 h-8 mx-auto mb-2 text-muted-foreground" />
                  <p className="text-2xl font-bold">34</p>
                  <p className="text-xs text-muted-foreground">Security Rules</p>
                </div>
              </div>
              <Button className="w-full mt-4" data-testid="btn-run-full-analysis">
                <Sparkles className="w-4 h-4 mr-2" />
                Run Full Environment Analysis
              </Button>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="insights" className="mt-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Card>
              <CardHeader>
                <div className="flex items-center gap-2">
                  <CheckCircle className="w-5 h-5 text-green-500" />
                  <CardTitle className="text-lg">Migration Readiness</CardTitle>
                </div>
              </CardHeader>
              <CardContent>
                <div className="space-y-4">
                  <div>
                    <div className="flex justify-between text-sm mb-1">
                      <span>Overall Readiness</span>
                      <span className="font-medium">78%</span>
                    </div>
                    <div className="h-2 bg-muted rounded-full overflow-hidden">
                      <div className="h-full bg-green-500 rounded-full" style={{ width: "78%" }} />
                    </div>
                  </div>
                  <div className="space-y-2 text-sm">
                    <div className="flex items-center gap-2">
                      <CheckCircle className="w-4 h-4 text-green-500" />
                      <span>Data model analysis complete</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <CheckCircle className="w-4 h-4 text-green-500" />
                      <span>Expression mapping generated</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <Clock className="w-4 h-4 text-yellow-500" />
                      <span>Security review in progress</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <AlertTriangle className="w-4 h-4 text-muted-foreground" />
                      <span>Performance testing pending</span>
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <div className="flex items-center gap-2">
                  <AlertTriangle className="w-5 h-5 text-yellow-500" />
                  <CardTitle className="text-lg">Attention Required</CardTitle>
                </div>
              </CardHeader>
              <CardContent>
                <div className="space-y-3">
                  <div className="p-3 bg-yellow-500/10 rounded-lg border border-yellow-500/20">
                    <p className="text-sm font-medium">35 expressions need manual review</p>
                    <p className="text-xs text-muted-foreground">Qlik-specific functions without DAX equivalent</p>
                  </div>
                  <div className="p-3 bg-yellow-500/10 rounded-lg border border-yellow-500/20">
                    <p className="text-sm font-medium">12 data sources require mapping</p>
                    <p className="text-xs text-muted-foreground">Connection strings need Power BI configuration</p>
                  </div>
                  <div className="p-3 bg-yellow-500/10 rounded-lg border border-yellow-500/20">
                    <p className="text-sm font-medium">Section Access in 8 applications</p>
                    <p className="text-xs text-muted-foreground">Requires RLS configuration in Power BI</p>
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card className="md:col-span-2">
              <CardHeader>
                <div className="flex items-center gap-2">
                  <Lightbulb className="w-5 h-5 text-blue-500" />
                  <CardTitle className="text-lg">AI Recommendations</CardTitle>
                </div>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="p-4 border rounded-lg">
                    <div className="flex items-center gap-2 mb-2">
                      <Badge variant="outline" className="bg-blue-500/10 text-blue-500 border-blue-500/20">High Impact</Badge>
                    </div>
                    <p className="font-medium text-sm mb-1">Consolidate duplicate data models</p>
                    <p className="text-xs text-muted-foreground">
                      23 applications share similar data models. Consolidating could reduce maintenance by 40%.
                    </p>
                  </div>
                  <div className="p-4 border rounded-lg">
                    <div className="flex items-center gap-2 mb-2">
                      <Badge variant="outline" className="bg-green-500/10 text-green-500 border-green-500/20">Quick Win</Badge>
                    </div>
                    <p className="font-medium text-sm mb-1">Enable incremental refresh</p>
                    <p className="text-xs text-muted-foreground">
                      45 large datasets would benefit from incremental refresh, reducing load times by 70%.
                    </p>
                  </div>
                  <div className="p-4 border rounded-lg">
                    <div className="flex items-center gap-2 mb-2">
                      <Badge variant="outline" className="bg-purple-500/10 text-purple-500 border-purple-500/20">Best Practice</Badge>
                    </div>
                    <p className="font-medium text-sm mb-1">Implement star schema</p>
                    <p className="text-xs text-muted-foreground">
                      Converting 18 snowflake models to star schema would improve query performance by 50%.
                    </p>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}

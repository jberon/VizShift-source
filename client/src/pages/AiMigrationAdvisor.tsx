import { useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useToast } from "@/hooks/use-toast";
import { useDemoMode } from "@/contexts/DemoModeContext";
import { apiRequest } from "@/lib/queryClient";
import {
  Bot,
  Sparkles,
  Send,
  Lightbulb,
  CheckCircle2,
  AlertTriangle,
  Code2,
  ArrowRight,
  Copy,
  RefreshCw,
  MessageSquare,
  Target,
  TrendingUp,
  Brain,
  Zap,
  FileText,
  Loader2,
  ThumbsUp,
  ThumbsDown,
  BookOpen
} from "lucide-react";

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  timestamp: Date;
  expressionAnalysis?: ExpressionAnalysis;
}

interface ExpressionAnalysis {
  originalExpression: string;
  convertedDax: string;
  confidence: number;
  explanation: string;
  patterns: string[];
  recommendations: string[];
  alternatives?: string[];
}

const sampleQuestions = [
  "How do I convert this Qlik expression: Sum({$<Year={2024}>} Sales)?",
  "What's the DAX equivalent of Aggr() function?",
  "How should I handle Set Analysis with P() element function?",
  "Best practices for migrating running totals from Qlik to Power BI?",
  "How do I implement Alternate States in Power BI?",
  "What's the Power BI equivalent of Dual() function?",
  "How to handle Section Access migration to RLS?",
];

const demoResponses: Record<string, ExpressionAnalysis> = {
  "set_analysis": {
    originalExpression: "Sum({$<Year={2024}>} Sales)",
    convertedDax: "CALCULATE(\n  SUM(Sales[Amount]),\n  Sales[Year] = 2024\n)",
    confidence: 98,
    explanation: "This is a basic Set Analysis pattern with a single field modifier. The {$} indicates the current selection context, and <Year={2024}> applies a filter on the Year field. In DAX, we use CALCULATE() to modify the filter context, applying the Year filter directly.",
    patterns: ["Basic Set Modifier", "Single Value Filter", "Current Selection Context"],
    recommendations: [
      "Consider using a Date table relationship for better performance",
      "Create a reusable measure if this pattern is used frequently",
      "Test with both direct and relationship-based filtering"
    ],
    alternatives: [
      "Using FILTER: CALCULATE(SUM(Sales[Amount]), FILTER(ALL(Sales[Year]), Sales[Year] = 2024))",
      "Using variable: VAR TargetYear = 2024 RETURN CALCULATE(SUM(Sales[Amount]), Sales[Year] = TargetYear)"
    ]
  },
  "aggr": {
    originalExpression: "Avg(Aggr(Sum(Sales), CustomerID))",
    convertedDax: "AVERAGEX(\n  VALUES(Customers[CustomerID]),\n  CALCULATE(SUM(Sales[Amount]))\n)",
    confidence: 85,
    explanation: "Aggr() in Qlik creates a virtual table with aggregated values at a specified grain. The outer Avg() then calculates the average of those values. In DAX, we use AVERAGEX to iterate over each CustomerID and calculate the sum for each, then average the results.",
    patterns: ["Aggr Function", "Nested Aggregation", "Grain Change"],
    recommendations: [
      "Verify the grain matches your expected output",
      "Consider using SUMMARIZE for complex groupings",
      "Test performance with large datasets",
      "Document the business logic for future maintenance"
    ],
    alternatives: [
      "Using SUMMARIZE: AVERAGEX(SUMMARIZE(Sales, Customers[CustomerID], \"CustTotal\", SUM(Sales[Amount])), [CustTotal])"
    ]
  },
  "element_function": {
    originalExpression: "Sum({$<Year=P({$<Region={'West'}>} Year)>} Sales)",
    convertedDax: "VAR WestYears = \n  CALCULATETABLE(\n    VALUES(Sales[Year]),\n    Sales[Region] = \"West\"\n  )\nRETURN\nCALCULATE(\n  SUM(Sales[Amount]),\n  Sales[Year] IN WestYears\n)",
    confidence: 78,
    explanation: "The P() element function returns the possible values of a field given a specific filter context. This creates an indirect selection - finding years where Region was 'West', then filtering sales by those years. In DAX, we use CALCULATETABLE to capture the filtered values, then apply them as a filter.",
    patterns: ["P() Element Function", "Indirect Selection", "Nested Set Analysis"],
    recommendations: [
      "Test bidirectional relationships as an alternative",
      "Consider performance implications with large datasets",
      "Document the business requirement clearly",
      "Verify the results match Qlik output exactly"
    ],
    alternatives: [
      "Using TREATAS for virtual relationships",
      "Creating a calculated table for the intermediate result"
    ]
  }
};

export default function AiMigrationAdvisor() {
  const { toast } = useToast();
  const { isDemoMode } = useDemoMode();
  const [activeTab, setActiveTab] = useState("chat");
  const [inputMessage, setInputMessage] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [conversationId, setConversationId] = useState<string | undefined>();

  // Detect if message contains a Qlik expression pattern
  const detectQlikExpression = (message: string): string | null => {
    const patterns = [
      /\bSum\s*\(/i,
      /\bCount\s*\(/i,
      /\bAggr\s*\(/i,
      /\{[$\w]*</,
      /\bDual\s*\(/i,
      /\bIf\s*\(/i,
      /\bPick\s*\(/i,
      /\bP\s*\(/i,
    ];

    for (const pattern of patterns) {
      const match = message.match(pattern);
      if (match) {
        // Extract the expression (simplified - takes from match to end of parenthesis context)
        const startIdx = match.index!;
        const beforeMatch = message.substring(0, startIdx);
        const afterMatch = message.substring(startIdx);
        // Look for the first complete function or expression
        const endIdx = afterMatch.search(/[)\]}\s,.](?:\s|$)/);
        if (endIdx > -1) {
          return afterMatch.substring(0, endIdx + 1);
        }
      }
    }
    return null;
  };

  const getAiResponse = async (userMessage: string): Promise<ChatMessage> => {
    // In demo mode, use old behavior
    if (isDemoMode) {
      const lowerMessage = userMessage.toLowerCase();
      let analysis: ExpressionAnalysis | undefined;
      let responseContent = "";

      if (lowerMessage.includes("sum") && lowerMessage.includes("year") || lowerMessage.includes("{$<")) {
        analysis = demoResponses["set_analysis"];
        responseContent = `I'll help you convert that Set Analysis expression!

**Analysis:**
${analysis.explanation}

**Converted DAX:**
\`\`\`dax
${analysis.convertedDax}
\`\`\`

**Confidence Level:** ${analysis.confidence}%

**Patterns Detected:**
${analysis.patterns.map(p => `- ${p}`).join('\n')}

**Recommendations:**
${analysis.recommendations.map(r => `- ${r}`).join('\n')}

Would you like me to explain any part in more detail?`;
      } else if (lowerMessage.includes("aggr")) {
        analysis = demoResponses["aggr"];
        responseContent = `Great question about the Aggr() function!

**Analysis:**
${analysis.explanation}

**Converted DAX:**
\`\`\`dax
${analysis.convertedDax}
\`\`\`

**Confidence Level:** ${analysis.confidence}%

**Key Insight:** The Aggr() function is one of the more complex Qlik patterns to migrate because it changes the aggregation grain. AVERAGEX in DAX provides equivalent functionality.

**Recommendations:**
${analysis.recommendations.map(r => `- ${r}`).join('\n')}`;
      } else if (lowerMessage.includes("p(") || lowerMessage.includes("element")) {
        analysis = demoResponses["element_function"];
        responseContent = `The P() element function is an advanced pattern. Let me break it down:

**Analysis:**
${analysis.explanation}

**Converted DAX:**
\`\`\`dax
${analysis.convertedDax}
\`\`\`

**Confidence Level:** ${analysis.confidence}%

**Important:** This pattern requires careful testing as the indirect selection behavior can differ between Qlik and Power BI.

**Recommendations:**
${analysis.recommendations.map(r => `- ${r}`).join('\n')}`;
      } else if (lowerMessage.includes("alternate state")) {
        responseContent = `**Alternate States Migration**

Qlik Alternate States allow multiple independent selections on the same visualization. Power BI doesn't have a direct equivalent, but there are several approaches:

**Option 1: Duplicate Tables**
Create copies of dimension tables (e.g., DateTable1, DateTable2) with independent relationships. This allows independent filtering.

**Option 2: Calculation Groups**
Use calculation groups to switch between different filter contexts dynamically.

**Option 3: What-If Parameters**
For comparison scenarios, Power BI's What-If parameters can provide similar functionality.

**Recommended Approach:**
1. Analyze how alternate states are used in your Qlik apps
2. Most common use case is comparison views - these can be handled with duplicate tables
3. Create a mapping document for each alternate state usage

Would you like me to provide a specific example?`;
      } else if (lowerMessage.includes("dual")) {
        responseContent = `**Dual() Function Migration**

The Dual() function in Qlik associates a numeric value with a text value, primarily for sorting. Power BI handles this differently:

**Power BI Approach:**
1. Create two separate columns:
   - Display column: \`FORMAT(Date[Date], "MMMM")\` for month names
   - Sort column: \`MONTH(Date[Date])\` for numeric sort values

2. Configure "Sort by Column":
   - In Model view, select the display column
   - Set "Sort by Column" to the numeric column

**Example:**
\`\`\`dax
// In your Date table
MonthName = FORMAT('Date'[Date], "MMMM")
MonthNumber = MONTH('Date'[Date])
// Then sort MonthName by MonthNumber in Model view
\`\`\`

**Key Difference:** Power BI separates display and sort logic at the model level rather than expression level.`;
      } else if (lowerMessage.includes("section access") || lowerMessage.includes("rls")) {
        responseContent = `**Section Access to RLS Migration**

Section Access in Qlik controls data access at the row level. Power BI uses Row-Level Security (RLS) for similar functionality.

**Migration Steps:**

1. **Identify Section Access Fields:**
   - ACCESS, USERID, NTNAME, GROUP, etc.

2. **Create RLS Roles in Power BI:**
   - Model view → Manage Roles
   - Define DAX filter expressions

3. **Example Conversion:**

Qlik Section Access:
\`\`\`
LOAD * INLINE [
  ACCESS, USERID, REGION
  USER, domain\\john, North
  USER, domain\\jane, South
];
\`\`\`

Power BI RLS:
\`\`\`dax
// Role: Regional Access
[Region] = LOOKUPVALUE(
  UserSecurity[Region],
  UserSecurity[Email],
  USERPRINCIPALNAME()
)
\`\`\`

**Important Considerations:**
- Create a security mapping table
- Test with actual users before going live
- Document all role definitions
- Consider using Azure AD groups for scalability

Would you like help with a specific Section Access pattern?`;
      } else {
        responseContent = `I'd be happy to help with your Qlik to Power BI migration question!

Based on your query, here are some general guidelines:

**Common Migration Patterns:**
1. **Set Analysis → CALCULATE()** - Most set modifiers translate to CALCULATE with filters
2. **Aggr() → SUMMARIZE/AVERAGEX** - Change aggregation grain using iterator functions
3. **Variables → DAX Variables** - Use VAR/RETURN syntax

**Best Practices:**
- Always test converted expressions with sample data
- Document complex conversions for team reference
- Use the Automated Conversion Engine for bulk conversions

**Quick Tips:**
- Start with high-confidence patterns (90%+)
- Focus on business-critical reports first
- Create a validation checklist for each conversion

Could you provide a specific expression or scenario you'd like me to analyze?`;
      }

      return {
        id: `msg-${Date.now()}`,
        role: "assistant",
        content: responseContent,
        timestamp: new Date(),
        expressionAnalysis: analysis
      };
    }

    // Real API mode
    try {
      const detectedExpression = detectQlikExpression(userMessage);

      // Prepare chat API call
      const chatRequest = { 
        message: userMessage,
        ...(conversationId && { conversationId })
      };

      // If expression detected, call both APIs in parallel
      if (detectedExpression) {
        const [chatRes, convertRes] = await Promise.all([
          apiRequest("POST", "/api/ai/chat", chatRequest),
          apiRequest("POST", "/api/expressions/convert", {
            expression: detectedExpression,
            expressionType: "auto"
          })
        ]);

        const chatData = await chatRes.json();
        const convertData = await convertRes.json();

        // Update conversation ID if provided
        if (chatData.conversationId) {
          setConversationId(chatData.conversationId);
        }

        // Combine the AI response with expression analysis
        const analysis: ExpressionAnalysis = {
          originalExpression: convertData.originalExpression,
          convertedDax: convertData.convertedExpression,
          confidence: convertData.confidenceScore * 100,
          explanation: chatData.response,
          patterns: convertData.patternsUsed || [],
          recommendations: convertData.matchedPatterns?.map((p: { recommendation?: string; description?: string }) => p.recommendation || p.description) || []
        };

        return {
          id: `msg-${Date.now()}`,
          role: "assistant",
          content: chatData.response,
          timestamp: new Date(),
          expressionAnalysis: analysis
        };
      } else {
        // No expression, just call chat API
        const chatRes = await apiRequest("POST", "/api/ai/chat", chatRequest);
        const chatData = await chatRes.json();

        // Update conversation ID if provided
        if (chatData.conversationId) {
          setConversationId(chatData.conversationId);
        }

        return {
          id: `msg-${Date.now()}`,
          role: "assistant",
          content: chatData.response,
          timestamp: new Date()
        };
      }
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : "Unknown error occurred";
      toast({
        title: "Error",
        description: `Failed to get AI response: ${errorMessage}`,
        variant: "destructive"
      });

      return {
        id: `msg-${Date.now()}`,
        role: "assistant",
        content: "I apologize, but I encountered an error processing your request. Please try again.",
        timestamp: new Date()
      };
    }
  };

  const handleSend = async () => {
    if (!inputMessage.trim()) return;

    const userMessage: ChatMessage = {
      id: `msg-${Date.now()}`,
      role: "user",
      content: inputMessage,
      timestamp: new Date()
    };

    setMessages(prev => [...prev, userMessage]);
    setInputMessage("");
    setIsLoading(true);

    try {
      const response = await getAiResponse(inputMessage);
      setMessages(prev => [...prev, response]);
    } finally {
      setIsLoading(false);
    }
  };

  const handleQuickQuestion = (question: string) => {
    setInputMessage(question);
  };

  const handleCopyDax = (dax: string) => {
    navigator.clipboard.writeText(dax);
    toast({
      title: "Copied",
      description: "DAX expression copied to clipboard."
    });
  };

  return (
    <ScrollArea className="h-[calc(100vh-4rem)]">
      <div className="p-6 space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <div className="flex items-center gap-3 mb-2">
              <div className="p-2 rounded-lg bg-gradient-to-br from-violet-500/20 to-cyan-500/20">
                <Bot className="h-6 w-6 text-violet-500" />
              </div>
              <h1 className="text-2xl font-bold">AI Migration Advisor</h1>
              <Badge className="bg-gradient-to-r from-violet-500/10 to-cyan-500/10 text-violet-500">
                <Sparkles className="h-3 w-3 mr-1" />
                AI-Powered
              </Badge>
            </div>
            <p className="text-muted-foreground">
              Get intelligent guidance on Qlik expression conversion, migration patterns, and best practices
            </p>
          </div>
        </div>

        <div className="grid grid-cols-4 gap-4">
          <Card>
            <CardContent className="p-4">
              <div className="flex items-center gap-3">
                <div className="p-2 rounded-lg bg-violet-500/10">
                  <Brain className="h-5 w-5 text-violet-500" />
                </div>
                <div>
                  <p className="text-2xl font-bold">GPT-5</p>
                  <p className="text-sm text-muted-foreground">AI Model</p>
                </div>
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <div className="flex items-center gap-3">
                <div className="p-2 rounded-lg bg-green-500/10">
                  <CheckCircle2 className="h-5 w-5 text-green-500" />
                </div>
                <div>
                  <p className="text-2xl font-bold">500+</p>
                  <p className="text-sm text-muted-foreground">Patterns Trained</p>
                </div>
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <div className="flex items-center gap-3">
                <div className="p-2 rounded-lg bg-blue-500/10">
                  <Target className="h-5 w-5 text-blue-500" />
                </div>
                <div>
                  <p className="text-2xl font-bold">95%</p>
                  <p className="text-sm text-muted-foreground">Accuracy Rate</p>
                </div>
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <div className="flex items-center gap-3">
                <div className="p-2 rounded-lg bg-orange-500/10">
                  <Zap className="h-5 w-5 text-orange-500" />
                </div>
                <div>
                  <p className="text-2xl font-bold">&lt;2s</p>
                  <p className="text-sm text-muted-foreground">Response Time</p>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>

        <Tabs value={activeTab} onValueChange={setActiveTab}>
          <TabsList>
            <TabsTrigger value="chat" data-testid="tab-chat">
              <MessageSquare className="h-4 w-4 mr-2" />
              Chat
            </TabsTrigger>
            <TabsTrigger value="examples" data-testid="tab-examples">
              <BookOpen className="h-4 w-4 mr-2" />
              Example Queries
            </TabsTrigger>
            <TabsTrigger value="capabilities" data-testid="tab-capabilities">
              <Lightbulb className="h-4 w-4 mr-2" />
              Capabilities
            </TabsTrigger>
          </TabsList>

          <TabsContent value="chat" className="space-y-4">
            <Card className="h-[500px] flex flex-col">
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-2 text-lg">
                  <Bot className="h-5 w-5" />
                  Migration Assistant
                </CardTitle>
              </CardHeader>
              <CardContent className="flex-1 flex flex-col overflow-hidden">
                <ScrollArea className="flex-1 pr-4">
                  <div className="space-y-4 pb-4">
                    {messages.length === 0 && (
                      <div className="text-center py-12 text-muted-foreground">
                        <Bot className="h-12 w-12 mx-auto mb-4 opacity-50" />
                        <p className="font-medium">Ask me anything about Qlik to Power BI migration</p>
                        <p className="text-sm mt-1">I can help with expression conversion, best practices, and troubleshooting</p>
                      </div>
                    )}
                    {messages.map((message) => (
                      <div
                        key={message.id}
                        className={`flex gap-3 ${message.role === "user" ? "justify-end" : ""}`}
                      >
                        {message.role === "assistant" && (
                          <div className="p-2 h-8 w-8 rounded-lg bg-gradient-to-br from-violet-500/20 to-cyan-500/20 flex items-center justify-center">
                            <Bot className="h-4 w-4 text-violet-500" />
                          </div>
                        )}
                        <div
                          className={`max-w-[80%] rounded-lg p-4 ${
                            message.role === "user"
                              ? "bg-primary text-primary-foreground"
                              : "bg-muted"
                          }`}
                        >
                          <div className="prose prose-sm dark:prose-invert max-w-none">
                            <pre className="whitespace-pre-wrap font-sans text-sm">
                              {message.content}
                            </pre>
                          </div>
                          {message.role === "assistant" && (
                            <div className="flex items-center gap-2 mt-3 pt-3 border-t">
                              <Button variant="ghost" size="sm" className="h-7" data-testid="button-helpful-yes">
                                <ThumbsUp className="h-3 w-3 mr-1" />
                                Helpful
                              </Button>
                              <Button variant="ghost" size="sm" className="h-7" data-testid="button-helpful-no">
                                <ThumbsDown className="h-3 w-3 mr-1" />
                                Not Helpful
                              </Button>
                              {message.expressionAnalysis && (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  className="h-7 ml-auto"
                                  onClick={() => handleCopyDax(message.expressionAnalysis!.convertedDax)}
                                  data-testid="button-copy-dax"
                                >
                                  <Copy className="h-3 w-3 mr-1" />
                                  Copy DAX
                                </Button>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    ))}
                    {isLoading && (
                      <div className="flex gap-3">
                        <div className="p-2 h-8 w-8 rounded-lg bg-gradient-to-br from-violet-500/20 to-cyan-500/20 flex items-center justify-center">
                          <Bot className="h-4 w-4 text-violet-500" />
                        </div>
                        <div className="bg-muted rounded-lg p-4">
                          <div className="flex items-center gap-2 text-sm text-muted-foreground">
                            <Loader2 className="h-4 w-4 animate-spin" />
                            Analyzing your question...
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                </ScrollArea>
                <div className="border-t pt-4">
                  <div className="flex gap-2">
                    <Textarea
                      placeholder="Ask about expression conversion, migration patterns, or best practices..."
                      value={inputMessage}
                      onChange={(e) => setInputMessage(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.shiftKey) {
                          e.preventDefault();
                          handleSend();
                        }
                      }}
                      className="min-h-[60px] resize-none"
                      data-testid="input-message"
                    />
                    <Button
                      onClick={handleSend}
                      disabled={isLoading || !inputMessage.trim()}
                      className="h-auto"
                      data-testid="button-send"
                    >
                      <Send className="h-4 w-4" />
                    </Button>
                  </div>
                  <div className="flex flex-wrap gap-2 mt-3">
                    <p className="text-xs text-muted-foreground w-full">Quick questions:</p>
                    {sampleQuestions.slice(0, 3).map((q, i) => (
                      <Button
                        key={i}
                        variant="outline"
                        size="sm"
                        className="text-xs h-7"
                        onClick={() => handleQuickQuestion(q)}
                        data-testid={`button-quick-${i}`}
                      >
                        {q.length > 50 ? q.substring(0, 50) + "..." : q}
                      </Button>
                    ))}
                  </div>
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="examples" className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle>Sample Questions</CardTitle>
                <CardDescription>
                  Click any question to ask the AI advisor
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-2 gap-3">
                  {sampleQuestions.map((question, index) => (
                    <div
                      key={index}
                      className="p-4 rounded-lg border hover:border-violet-500/50 cursor-pointer transition-colors"
                      onClick={() => {
                        handleQuickQuestion(question);
                        setActiveTab("chat");
                      }}
                      data-testid={`example-question-${index}`}
                    >
                      <div className="flex items-start gap-3">
                        <MessageSquare className="h-4 w-4 text-violet-500 mt-1 flex-shrink-0" />
                        <p className="text-sm">{question}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="capabilities" className="space-y-4">
            <div className="grid grid-cols-3 gap-4">
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Code2 className="h-5 w-5 text-violet-500" />
                    Expression Conversion
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <ul className="space-y-2 text-sm">
                    <li className="flex items-start gap-2">
                      <CheckCircle2 className="h-4 w-4 text-green-500 mt-0.5" />
                      Set Analysis to CALCULATE
                    </li>
                    <li className="flex items-start gap-2">
                      <CheckCircle2 className="h-4 w-4 text-green-500 mt-0.5" />
                      Aggr() to iterator functions
                    </li>
                    <li className="flex items-start gap-2">
                      <CheckCircle2 className="h-4 w-4 text-green-500 mt-0.5" />
                      Variable syntax translation
                    </li>
                    <li className="flex items-start gap-2">
                      <CheckCircle2 className="h-4 w-4 text-green-500 mt-0.5" />
                      Conditional logic (If/Pick)
                    </li>
                  </ul>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Lightbulb className="h-5 w-5 text-amber-500" />
                    Best Practices
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <ul className="space-y-2 text-sm">
                    <li className="flex items-start gap-2">
                      <CheckCircle2 className="h-4 w-4 text-green-500 mt-0.5" />
                      Performance optimization
                    </li>
                    <li className="flex items-start gap-2">
                      <CheckCircle2 className="h-4 w-4 text-green-500 mt-0.5" />
                      Data model design
                    </li>
                    <li className="flex items-start gap-2">
                      <CheckCircle2 className="h-4 w-4 text-green-500 mt-0.5" />
                      Security migration
                    </li>
                    <li className="flex items-start gap-2">
                      <CheckCircle2 className="h-4 w-4 text-green-500 mt-0.5" />
                      Testing strategies
                    </li>
                  </ul>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <TrendingUp className="h-5 w-5 text-blue-500" />
                    Migration Guidance
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <ul className="space-y-2 text-sm">
                    <li className="flex items-start gap-2">
                      <CheckCircle2 className="h-4 w-4 text-green-500 mt-0.5" />
                      Project planning
                    </li>
                    <li className="flex items-start gap-2">
                      <CheckCircle2 className="h-4 w-4 text-green-500 mt-0.5" />
                      Risk assessment
                    </li>
                    <li className="flex items-start gap-2">
                      <CheckCircle2 className="h-4 w-4 text-green-500 mt-0.5" />
                      Parallel run strategies
                    </li>
                    <li className="flex items-start gap-2">
                      <CheckCircle2 className="h-4 w-4 text-green-500 mt-0.5" />
                      Adoption tracking
                    </li>
                  </ul>
                </CardContent>
              </Card>
            </div>
          </TabsContent>
        </Tabs>
      </div>
    </ScrollArea>
  );
}

import { useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Activity,
  Zap,
  Database,
  Radio,
  ArrowRight,
  CheckCircle,
  Clock,
  AlertTriangle,
  TrendingUp,
  Settings,
  Filter,
  Layers,
  GitBranch,
  Target,
  BarChart3,
  Gauge,
  RefreshCw,
  Server,
  Workflow,
  MonitorDot,
  Timer,
  AlertCircle,
  Scale,
  ExternalLink,
  Copy,
  Play,
} from "lucide-react";
import { useDemoMode } from "@/contexts/DemoModeContext";

interface EventSource {
  name: string;
  type: string;
  latency: string;
  throughput: string;
  useCase: string;
  qlikEquivalent: string;
}

interface TransformOperator {
  name: string;
  description: string;
  syntax: string;
  example: string;
  category: string;
}

interface Destination {
  name: string;
  type: string;
  latency: string;
  bestFor: string;
  limitations: string;
}

interface MonitoringMetric {
  name: string;
  description: string;
  threshold: string;
  action: string;
}

const eventSources: EventSource[] = [
  {
    name: "Azure IoT Hub",
    type: "IoT Telemetry",
    latency: "< 100ms",
    throughput: "Millions/sec",
    useCase: "Device telemetry, sensor data",
    qlikEquivalent: "QlikView Direct API",
  },
  {
    name: "Azure Event Hubs",
    type: "Event Streaming",
    latency: "< 50ms",
    throughput: "Millions/sec",
    useCase: "Application events, logs, clickstream",
    qlikEquivalent: "Qlik Data Gateway",
  },
  {
    name: "Apache Kafka",
    type: "Distributed Streaming",
    latency: "< 10ms",
    throughput: "Very High",
    useCase: "High-volume event processing",
    qlikEquivalent: "Qlik Replicate CDC",
  },
  {
    name: "Custom Apps",
    type: "REST/Webhook",
    latency: "< 200ms",
    throughput: "Medium",
    useCase: "Custom integrations, APIs",
    qlikEquivalent: "Qlik Web Connectors",
  },
  {
    name: "Azure Blob Storage",
    type: "File Events",
    latency: "< 1s",
    throughput: "High",
    useCase: "File arrival triggers, batch events",
    qlikEquivalent: "Qlik Directory Connector",
  },
  {
    name: "Database CDC",
    type: "Change Data Capture",
    latency: "< 500ms",
    throughput: "High",
    useCase: "Database change tracking",
    qlikEquivalent: "Qlik Replicate",
  },
];

const transformOperators: TransformOperator[] = [
  {
    name: "Filter",
    description: "Remove events that don't match criteria",
    syntax: "Filter(condition)",
    example: "Filter(temperature > 100)",
    category: "Filtering",
  },
  {
    name: "Project",
    description: "Select and rename fields",
    syntax: "Project(field1, field2 as alias)",
    example: "Project(deviceId, temp as temperature)",
    category: "Transformation",
  },
  {
    name: "Aggregate",
    description: "Compute aggregations over windows",
    syntax: "Aggregate(function, groupBy)",
    example: "Aggregate(avg(temp), deviceId)",
    category: "Aggregation",
  },
  {
    name: "Tumbling Window",
    description: "Fixed-size, non-overlapping time windows",
    syntax: "TumblingWindow(duration)",
    example: "TumblingWindow(1 minute)",
    category: "Windowing",
  },
  {
    name: "Hopping Window",
    description: "Fixed-size, overlapping windows",
    syntax: "HoppingWindow(size, hop)",
    example: "HoppingWindow(5 min, 1 min)",
    category: "Windowing",
  },
  {
    name: "Session Window",
    description: "Dynamic windows based on activity",
    syntax: "SessionWindow(timeout)",
    example: "SessionWindow(30 seconds)",
    category: "Windowing",
  },
  {
    name: "Join",
    description: "Combine streams or reference data",
    syntax: "Join(stream, condition)",
    example: "Join(devices ON deviceId)",
    category: "Join",
  },
  {
    name: "Union",
    description: "Merge multiple streams",
    syntax: "Union(stream1, stream2)",
    example: "Union(iotStream, apiStream)",
    category: "Join",
  },
];

const destinations: Destination[] = [
  {
    name: "KQL Database",
    type: "Real-time Analytics",
    latency: "< 1 second",
    bestFor: "Time-series analytics, log analysis, dashboards",
    limitations: "Query complexity limits",
  },
  {
    name: "Lakehouse",
    type: "Delta Lake Storage",
    latency: "Near real-time",
    bestFor: "Long-term storage, batch analytics, ML training",
    limitations: "Higher latency than KQL",
  },
  {
    name: "Power BI Dataset",
    type: "Direct Query",
    latency: "< 5 seconds",
    bestFor: "Real-time dashboards, alerts, monitoring",
    limitations: "Row limits, refresh constraints",
  },
  {
    name: "Reflex (Data Activator)",
    type: "Event-driven Actions",
    latency: "< 2 seconds",
    bestFor: "Alerts, triggers, automated responses",
    limitations: "Action rate limits",
  },
  {
    name: "Custom Endpoint",
    type: "HTTP/Webhook",
    latency: "Variable",
    bestFor: "External system integration, custom processing",
    limitations: "Requires custom implementation",
  },
  {
    name: "Azure Functions",
    type: "Serverless Compute",
    latency: "< 1 second",
    bestFor: "Custom transformations, enrichment",
    limitations: "Cold start latency",
  },
];

const monitoringMetrics: MonitoringMetric[] = [
  {
    name: "Input Throughput",
    description: "Events ingested per second",
    threshold: "> 10,000 events/sec",
    action: "Scale up if consistently above threshold",
  },
  {
    name: "Processing Latency",
    description: "Time from ingestion to output",
    threshold: "< 5 seconds (99th percentile)",
    action: "Optimize transformations if exceeded",
  },
  {
    name: "Watermark Delay",
    description: "How far behind real-time the stream is",
    threshold: "< 30 seconds",
    action: "Check for processing bottlenecks",
  },
  {
    name: "Error Rate",
    description: "Percentage of failed events",
    threshold: "< 0.1%",
    action: "Investigate source data quality",
  },
  {
    name: "Backlog Size",
    description: "Unprocessed events in queue",
    threshold: "< 1000 events",
    action: "Scale processing capacity",
  },
  {
    name: "Checkpoint Lag",
    description: "Time since last successful checkpoint",
    threshold: "< 1 minute",
    action: "Check destination availability",
  },
];

const comparisonData = [
  { feature: "Real-time Latency", qlik: "15-30 seconds", fabric: "< 1 second", improvement: "15-30x faster" },
  { feature: "Event Sources", qlik: "Limited connectors", fabric: "Native Azure + Kafka", improvement: "More options" },
  { feature: "Stream Processing", qlik: "Script-based", fabric: "Visual + code", improvement: "Easier to build" },
  { feature: "Windowing", qlik: "Manual implementation", fabric: "Built-in operators", improvement: "Simpler" },
  { feature: "Scalability", qlik: "Server-limited", fabric: "Auto-scale", improvement: "Elastic" },
  { feature: "Integration", qlik: "QVD files", fabric: "Native Fabric", improvement: "Seamless" },
];

export default function RealTimeAnalyticsGuide() {
  const { isDemoMode } = useDemoMode();
  const [selectedTab, setSelectedTab] = useState("overview");
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  const handleCopyCode = (code: string, id: string) => {
    navigator.clipboard.writeText(code);
    setCopiedCode(id);
    setTimeout(() => setCopiedCode(null), 2000);
  };

  const sampleKqlQuery = `// Real-time dashboard query
EventstreamData
| where ingestion_time() > ago(5m)
| summarize 
    AvgTemperature = avg(temperature),
    MaxTemperature = max(temperature),
    EventCount = count()
  by bin(timestamp, 1m), deviceId
| order by timestamp desc`;

  const sampleTransformCode = `// Eventstream transformation
source
| filter temperature > 0 and temperature < 200
| extend 
    tempCelsius = (temperature - 32) * 5/9,
    alertLevel = case(
        temperature > 150, "Critical",
        temperature > 100, "Warning",
        "Normal"
    )
| project timestamp, deviceId, tempCelsius, alertLevel`;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <Activity className="h-6 w-6 text-orange-500" />
          <h1 className="text-2xl font-bold" data-testid="text-page-title">Real-Time Analytics Guide</h1>
          <Badge className="bg-orange-500/10 text-orange-600 border-orange-200">Fabric Eventstreams</Badge>
        </div>
        <p className="text-muted-foreground">
          Implement real-time analytics with Microsoft Fabric Eventstreams for streaming data processing
        </p>
      </div>

      {!isDemoMode ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-12">
            <Activity className="h-12 w-12 text-muted-foreground mb-4" />
            <h3 className="text-lg font-medium mb-2">Enable Demo Mode</h3>
            <p className="text-muted-foreground text-center max-w-md">
              Enable demo mode to explore Fabric Eventstreams features and real-time analytics patterns.
            </p>
          </CardContent>
        </Card>
      ) : (
        <>
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
            <Card className="bg-gradient-to-br from-orange-500/10 to-orange-500/5">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium flex items-center gap-2">
                  <Zap className="h-4 w-4 text-orange-500" />
                  Latency
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="flex items-baseline gap-1">
                  <span className="text-3xl font-bold text-orange-600">&lt; 1s</span>
                </div>
                <p className="text-xs text-muted-foreground mt-1">End-to-end processing</p>
              </CardContent>
            </Card>

            <Card className="bg-gradient-to-br from-orange-500/10 to-orange-500/5">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium flex items-center gap-2">
                  <Radio className="h-4 w-4 text-orange-500" />
                  Sources
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="flex items-baseline gap-1">
                  <span className="text-3xl font-bold text-orange-600">6+</span>
                </div>
                <p className="text-xs text-muted-foreground mt-1">Native event sources</p>
              </CardContent>
            </Card>

            <Card className="bg-gradient-to-br from-orange-500/10 to-orange-500/5">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium flex items-center gap-2">
                  <Target className="h-4 w-4 text-orange-500" />
                  Destinations
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="flex items-baseline gap-1">
                  <span className="text-3xl font-bold text-orange-600">6</span>
                </div>
                <p className="text-xs text-muted-foreground mt-1">Output destinations</p>
              </CardContent>
            </Card>

            <Card className="bg-gradient-to-br from-orange-500/10 to-orange-500/5">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium flex items-center gap-2">
                  <Scale className="h-4 w-4 text-orange-500" />
                  Scale
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="flex items-baseline gap-1">
                  <span className="text-3xl font-bold text-orange-600">Auto</span>
                </div>
                <p className="text-xs text-muted-foreground mt-1">Elastic scaling</p>
              </CardContent>
            </Card>
          </div>

          <Tabs value={selectedTab} onValueChange={setSelectedTab}>
            <TabsList className="flex-wrap">
              <TabsTrigger value="overview" data-testid="tab-overview">
                <Workflow className="h-4 w-4 mr-2" />
                Eventstreams Overview
              </TabsTrigger>
              <TabsTrigger value="processing" data-testid="tab-processing">
                <Settings className="h-4 w-4 mr-2" />
                Stream Processing
              </TabsTrigger>
              <TabsTrigger value="destinations" data-testid="tab-destinations">
                <Target className="h-4 w-4 mr-2" />
                Destinations
              </TabsTrigger>
              <TabsTrigger value="monitoring" data-testid="tab-monitoring">
                <MonitorDot className="h-4 w-4 mr-2" />
                Monitoring & Optimization
              </TabsTrigger>
            </TabsList>

            <TabsContent value="overview" className="space-y-6">
              <div className="grid gap-4 md:grid-cols-2">
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <Workflow className="h-5 w-5 text-orange-500" />
                      Eventstream Architecture
                    </CardTitle>
                    <CardDescription>How Fabric Eventstreams processes real-time data</CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div className="flex items-center gap-3 p-3 rounded-lg bg-orange-500/10">
                      <Radio className="h-8 w-8 text-orange-500" />
                      <div className="flex-1">
                        <p className="font-medium">1. Event Sources</p>
                        <p className="text-sm text-muted-foreground">IoT Hub, Event Hubs, Kafka, Custom Apps</p>
                      </div>
                      <ArrowRight className="h-5 w-5 text-muted-foreground" />
                    </div>
                    <div className="flex items-center gap-3 p-3 rounded-lg bg-orange-500/10">
                      <Settings className="h-8 w-8 text-orange-500" />
                      <div className="flex-1">
                        <p className="font-medium">2. Stream Processing</p>
                        <p className="text-sm text-muted-foreground">Filter, Transform, Aggregate, Join</p>
                      </div>
                      <ArrowRight className="h-5 w-5 text-muted-foreground" />
                    </div>
                    <div className="flex items-center gap-3 p-3 rounded-lg bg-orange-500/10">
                      <Database className="h-8 w-8 text-orange-500" />
                      <div className="flex-1">
                        <p className="font-medium">3. Destinations</p>
                        <p className="text-sm text-muted-foreground">KQL DB, Lakehouse, Power BI, Reflex</p>
                      </div>
                    </div>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <Clock className="h-5 w-5 text-orange-500" />
                      Real-time vs Batch Processing
                    </CardTitle>
                    <CardDescription>When to use each approach</CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div className="space-y-3">
                      <div className="flex items-start gap-3 p-3 rounded-lg border">
                        <Zap className="h-5 w-5 text-orange-500 mt-0.5" />
                        <div>
                          <p className="font-medium text-orange-600">Real-time Streaming</p>
                          <ul className="text-sm text-muted-foreground mt-1 space-y-1">
                            <li>Latency-sensitive applications</li>
                            <li>IoT monitoring and alerts</li>
                            <li>Fraud detection</li>
                            <li>Live dashboards</li>
                          </ul>
                        </div>
                      </div>
                      <div className="flex items-start gap-3 p-3 rounded-lg border">
                        <RefreshCw className="h-5 w-5 text-blue-500 mt-0.5" />
                        <div>
                          <p className="font-medium text-blue-600">Batch Processing</p>
                          <ul className="text-sm text-muted-foreground mt-1 space-y-1">
                            <li>Historical analysis</li>
                            <li>Large-scale aggregations</li>
                            <li>ML model training</li>
                            <li>Report generation</li>
                          </ul>
                        </div>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              </div>

              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Radio className="h-5 w-5 text-orange-500" />
                    Event Sources
                  </CardTitle>
                  <CardDescription>Supported input sources for Eventstreams</CardDescription>
                </CardHeader>
                <CardContent>
                  <ScrollArea className="h-[400px]">
                    <div className="rounded-md border">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Source</TableHead>
                            <TableHead>Type</TableHead>
                            <TableHead>Latency</TableHead>
                            <TableHead>Throughput</TableHead>
                            <TableHead>Use Case</TableHead>
                            <TableHead>Qlik Equivalent</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {eventSources.map((source) => (
                            <TableRow key={source.name} data-testid={`row-source-${source.name.toLowerCase().replace(/\s+/g, '-')}`}>
                              <TableCell className="font-medium">{source.name}</TableCell>
                              <TableCell>
                                <Badge variant="secondary" className="bg-orange-500/10 text-orange-600">
                                  {source.type}
                                </Badge>
                              </TableCell>
                              <TableCell>{source.latency}</TableCell>
                              <TableCell>{source.throughput}</TableCell>
                              <TableCell className="text-sm text-muted-foreground">{source.useCase}</TableCell>
                              <TableCell className="text-sm">{source.qlikEquivalent}</TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  </ScrollArea>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <BarChart3 className="h-5 w-5 text-orange-500" />
                    Qlik vs Fabric Streaming Comparison
                  </CardTitle>
                  <CardDescription>Feature comparison for migration planning</CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="rounded-md border">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Feature</TableHead>
                          <TableHead>Qlik Streaming</TableHead>
                          <TableHead>Fabric Eventstreams</TableHead>
                          <TableHead>Improvement</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {comparisonData.map((row) => (
                          <TableRow key={row.feature} data-testid={`row-comparison-${row.feature.toLowerCase().replace(/\s+/g, '-')}`}>
                            <TableCell className="font-medium">{row.feature}</TableCell>
                            <TableCell className="text-muted-foreground">{row.qlik}</TableCell>
                            <TableCell className="text-orange-600">{row.fabric}</TableCell>
                            <TableCell>
                              <Badge className="bg-green-500/10 text-green-600 border-green-200">
                                {row.improvement}
                              </Badge>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Timer className="h-5 w-5 text-orange-500" />
                    Latency Considerations
                  </CardTitle>
                  <CardDescription>Understanding end-to-end latency in streaming pipelines</CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="grid gap-4 md:grid-cols-3">
                    <div className="p-4 rounded-lg border">
                      <div className="flex items-center gap-2 mb-2">
                        <Radio className="h-5 w-5 text-orange-500" />
                        <span className="font-medium">Ingestion Latency</span>
                      </div>
                      <p className="text-2xl font-bold text-orange-600">10-100ms</p>
                      <p className="text-sm text-muted-foreground mt-1">Time to receive events from source</p>
                    </div>
                    <div className="p-4 rounded-lg border">
                      <div className="flex items-center gap-2 mb-2">
                        <Settings className="h-5 w-5 text-orange-500" />
                        <span className="font-medium">Processing Latency</span>
                      </div>
                      <p className="text-2xl font-bold text-orange-600">100-500ms</p>
                      <p className="text-sm text-muted-foreground mt-1">Time to transform and enrich</p>
                    </div>
                    <div className="p-4 rounded-lg border">
                      <div className="flex items-center gap-2 mb-2">
                        <Target className="h-5 w-5 text-orange-500" />
                        <span className="font-medium">Output Latency</span>
                      </div>
                      <p className="text-2xl font-bold text-orange-600">100-1000ms</p>
                      <p className="text-sm text-muted-foreground mt-1">Time to write to destination</p>
                    </div>
                  </div>
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="processing" className="space-y-6">
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Filter className="h-5 w-5 text-orange-500" />
                    Transformation Operators
                  </CardTitle>
                  <CardDescription>Available operators for stream processing</CardDescription>
                </CardHeader>
                <CardContent>
                  <ScrollArea className="h-[400px]">
                    <div className="rounded-md border">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Operator</TableHead>
                            <TableHead>Category</TableHead>
                            <TableHead>Description</TableHead>
                            <TableHead>Syntax</TableHead>
                            <TableHead>Example</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {transformOperators.map((op) => (
                            <TableRow key={op.name} data-testid={`row-operator-${op.name.toLowerCase().replace(/\s+/g, '-')}`}>
                              <TableCell className="font-medium">{op.name}</TableCell>
                              <TableCell>
                                <Badge variant="secondary" className="bg-orange-500/10 text-orange-600">
                                  {op.category}
                                </Badge>
                              </TableCell>
                              <TableCell className="text-sm text-muted-foreground">{op.description}</TableCell>
                              <TableCell className="font-mono text-xs">{op.syntax}</TableCell>
                              <TableCell className="font-mono text-xs text-muted-foreground">{op.example}</TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  </ScrollArea>
                </CardContent>
              </Card>

              <div className="grid gap-4 md:grid-cols-2">
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <Layers className="h-5 w-5 text-orange-500" />
                      Windowing Functions
                    </CardTitle>
                    <CardDescription>Time-based aggregation windows</CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div className="p-4 rounded-lg border">
                      <div className="flex items-center justify-between mb-2">
                        <span className="font-medium">Tumbling Window</span>
                        <Badge variant="secondary">Fixed</Badge>
                      </div>
                      <p className="text-sm text-muted-foreground mb-2">
                        Non-overlapping, fixed-size windows. Events belong to exactly one window.
                      </p>
                      <div className="flex gap-1">
                        {[1, 2, 3, 4].map((i) => (
                          <div key={i} className="flex-1 h-8 bg-orange-500/20 rounded flex items-center justify-center text-xs">
                            W{i}
                          </div>
                        ))}
                      </div>
                    </div>
                    <div className="p-4 rounded-lg border">
                      <div className="flex items-center justify-between mb-2">
                        <span className="font-medium">Hopping Window</span>
                        <Badge variant="secondary">Overlapping</Badge>
                      </div>
                      <p className="text-sm text-muted-foreground mb-2">
                        Fixed-size windows that overlap. Events can belong to multiple windows.
                      </p>
                      <div className="relative h-12">
                        <div className="absolute top-0 left-0 w-1/2 h-6 bg-orange-500/20 rounded" />
                        <div className="absolute top-0 left-1/4 w-1/2 h-6 bg-orange-400/20 rounded border border-orange-300" />
                        <div className="absolute top-0 left-1/2 w-1/2 h-6 bg-orange-500/20 rounded" />
                      </div>
                    </div>
                    <div className="p-4 rounded-lg border">
                      <div className="flex items-center justify-between mb-2">
                        <span className="font-medium">Session Window</span>
                        <Badge variant="secondary">Dynamic</Badge>
                      </div>
                      <p className="text-sm text-muted-foreground mb-2">
                        Windows that expand based on activity with a timeout gap.
                      </p>
                      <div className="flex gap-2 items-center">
                        <div className="w-1/4 h-8 bg-orange-500/20 rounded" />
                        <div className="w-8 border-t border-dashed border-muted-foreground" />
                        <div className="w-1/3 h-8 bg-orange-500/20 rounded" />
                        <div className="w-8 border-t border-dashed border-muted-foreground" />
                        <div className="w-1/6 h-8 bg-orange-500/20 rounded" />
                      </div>
                    </div>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <GitBranch className="h-5 w-5 text-orange-500" />
                      Join Operations
                    </CardTitle>
                    <CardDescription>Combining streams and reference data</CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div className="p-4 rounded-lg border">
                      <div className="flex items-center justify-between mb-2">
                        <span className="font-medium">Stream-to-Stream Join</span>
                        <Badge variant="secondary" className="bg-orange-500/10 text-orange-600">Real-time</Badge>
                      </div>
                      <p className="text-sm text-muted-foreground">
                        Join two event streams based on a time window and key.
                      </p>
                      <code className="block mt-2 p-2 bg-muted rounded text-xs">
                        stream1 JOIN stream2 ON key WITHIN 5 minutes
                      </code>
                    </div>
                    <div className="p-4 rounded-lg border">
                      <div className="flex items-center justify-between mb-2">
                        <span className="font-medium">Reference Data Join</span>
                        <Badge variant="secondary" className="bg-blue-500/10 text-blue-600">Lookup</Badge>
                      </div>
                      <p className="text-sm text-muted-foreground">
                        Enrich streaming data with static reference data from a table.
                      </p>
                      <code className="block mt-2 p-2 bg-muted rounded text-xs">
                        events JOIN devices ON events.deviceId = devices.id
                      </code>
                    </div>
                    <div className="p-4 rounded-lg border">
                      <div className="flex items-center justify-between mb-2">
                        <span className="font-medium">Union Streams</span>
                        <Badge variant="secondary" className="bg-green-500/10 text-green-600">Merge</Badge>
                      </div>
                      <p className="text-sm text-muted-foreground">
                        Combine multiple streams with the same schema into one.
                      </p>
                      <code className="block mt-2 p-2 bg-muted rounded text-xs">
                        UNION iotStream, apiStream, fileStream
                      </code>
                    </div>
                  </CardContent>
                </Card>
              </div>

              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <AlertTriangle className="h-5 w-5 text-orange-500" />
                    Error Handling Patterns
                  </CardTitle>
                  <CardDescription>Best practices for handling streaming errors</CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="grid gap-4 md:grid-cols-2">
                    <div className="p-4 rounded-lg border">
                      <div className="flex items-center gap-2 mb-2">
                        <AlertCircle className="h-5 w-5 text-red-500" />
                        <span className="font-medium">Dead Letter Queue</span>
                      </div>
                      <p className="text-sm text-muted-foreground">
                        Route failed events to a separate queue for manual review and reprocessing.
                      </p>
                      <div className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
                        <CheckCircle className="h-4 w-4 text-green-500" />
                        Prevents data loss
                      </div>
                    </div>
                    <div className="p-4 rounded-lg border">
                      <div className="flex items-center gap-2 mb-2">
                        <RefreshCw className="h-5 w-5 text-blue-500" />
                        <span className="font-medium">Retry with Backoff</span>
                      </div>
                      <p className="text-sm text-muted-foreground">
                        Automatically retry failed operations with exponential backoff.
                      </p>
                      <div className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
                        <CheckCircle className="h-4 w-4 text-green-500" />
                        Handles transient failures
                      </div>
                    </div>
                    <div className="p-4 rounded-lg border">
                      <div className="flex items-center gap-2 mb-2">
                        <Filter className="h-5 w-5 text-amber-500" />
                        <span className="font-medium">Schema Validation</span>
                      </div>
                      <p className="text-sm text-muted-foreground">
                        Validate event schema before processing to catch malformed data early.
                      </p>
                      <div className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
                        <CheckCircle className="h-4 w-4 text-green-500" />
                        Early error detection
                      </div>
                    </div>
                    <div className="p-4 rounded-lg border">
                      <div className="flex items-center gap-2 mb-2">
                        <Activity className="h-5 w-5 text-purple-500" />
                        <span className="font-medium">Circuit Breaker</span>
                      </div>
                      <p className="text-sm text-muted-foreground">
                        Temporarily stop processing when error rate exceeds threshold.
                      </p>
                      <div className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
                        <CheckCircle className="h-4 w-4 text-green-500" />
                        Prevents cascade failures
                      </div>
                    </div>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Play className="h-5 w-5 text-orange-500" />
                    Sample Transformation Code
                  </CardTitle>
                  <CardDescription>Example stream processing transformation</CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="relative">
                    <Button
                      variant="outline"
                      size="sm"
                      className="absolute top-2 right-2"
                      onClick={() => handleCopyCode(sampleTransformCode, "transform")}
                      data-testid="button-copy-transform"
                    >
                      {copiedCode === "transform" ? (
                        <CheckCircle className="h-4 w-4 mr-1" />
                      ) : (
                        <Copy className="h-4 w-4 mr-1" />
                      )}
                      {copiedCode === "transform" ? "Copied" : "Copy"}
                    </Button>
                    <pre className="p-4 rounded-lg bg-muted overflow-x-auto text-sm font-mono">
                      {sampleTransformCode}
                    </pre>
                  </div>
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="destinations" className="space-y-6">
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Target className="h-5 w-5 text-orange-500" />
                    Output Destinations
                  </CardTitle>
                  <CardDescription>Available destinations for processed event data</CardDescription>
                </CardHeader>
                <CardContent>
                  <ScrollArea className="h-[350px]">
                    <div className="rounded-md border">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Destination</TableHead>
                            <TableHead>Type</TableHead>
                            <TableHead>Latency</TableHead>
                            <TableHead>Best For</TableHead>
                            <TableHead>Limitations</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {destinations.map((dest) => (
                            <TableRow key={dest.name} data-testid={`row-destination-${dest.name.toLowerCase().replace(/\s+/g, '-')}`}>
                              <TableCell className="font-medium">{dest.name}</TableCell>
                              <TableCell>
                                <Badge variant="secondary" className="bg-orange-500/10 text-orange-600">
                                  {dest.type}
                                </Badge>
                              </TableCell>
                              <TableCell>{dest.latency}</TableCell>
                              <TableCell className="text-sm text-muted-foreground">{dest.bestFor}</TableCell>
                              <TableCell className="text-sm text-muted-foreground">{dest.limitations}</TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  </ScrollArea>
                </CardContent>
              </Card>

              <div className="grid gap-4 md:grid-cols-2">
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <Database className="h-5 w-5 text-orange-500" />
                      KQL Database Destination
                    </CardTitle>
                    <CardDescription>Real-time analytics with Kusto Query Language</CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div className="space-y-3">
                      <div className="flex items-start gap-3 p-3 rounded-lg bg-orange-500/10">
                        <CheckCircle className="h-5 w-5 text-green-500 mt-0.5" />
                        <div>
                          <p className="font-medium">Sub-second Queries</p>
                          <p className="text-sm text-muted-foreground">Query billions of rows in milliseconds</p>
                        </div>
                      </div>
                      <div className="flex items-start gap-3 p-3 rounded-lg bg-orange-500/10">
                        <CheckCircle className="h-5 w-5 text-green-500 mt-0.5" />
                        <div>
                          <p className="font-medium">Time-series Optimized</p>
                          <p className="text-sm text-muted-foreground">Built-in functions for time-based analysis</p>
                        </div>
                      </div>
                      <div className="flex items-start gap-3 p-3 rounded-lg bg-orange-500/10">
                        <CheckCircle className="h-5 w-5 text-green-500 mt-0.5" />
                        <div>
                          <p className="font-medium">Native Integration</p>
                          <p className="text-sm text-muted-foreground">Direct connection to Power BI dashboards</p>
                        </div>
                      </div>
                    </div>
                    <div className="relative">
                      <Button
                        variant="outline"
                        size="sm"
                        className="absolute top-2 right-2"
                        onClick={() => handleCopyCode(sampleKqlQuery, "kql")}
                        data-testid="button-copy-kql"
                      >
                        {copiedCode === "kql" ? (
                          <CheckCircle className="h-4 w-4 mr-1" />
                        ) : (
                          <Copy className="h-4 w-4 mr-1" />
                        )}
                        {copiedCode === "kql" ? "Copied" : "Copy"}
                      </Button>
                      <pre className="p-4 rounded-lg bg-muted overflow-x-auto text-xs font-mono">
                        {sampleKqlQuery}
                      </pre>
                    </div>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <Server className="h-5 w-5 text-orange-500" />
                      Lakehouse Destination
                    </CardTitle>
                    <CardDescription>Delta Lake storage for historical analysis</CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div className="space-y-3">
                      <div className="flex items-start gap-3 p-3 rounded-lg bg-orange-500/10">
                        <CheckCircle className="h-5 w-5 text-green-500 mt-0.5" />
                        <div>
                          <p className="font-medium">Long-term Storage</p>
                          <p className="text-sm text-muted-foreground">Cost-effective storage for historical data</p>
                        </div>
                      </div>
                      <div className="flex items-start gap-3 p-3 rounded-lg bg-orange-500/10">
                        <CheckCircle className="h-5 w-5 text-green-500 mt-0.5" />
                        <div>
                          <p className="font-medium">Delta Format</p>
                          <p className="text-sm text-muted-foreground">ACID transactions and time travel</p>
                        </div>
                      </div>
                      <div className="flex items-start gap-3 p-3 rounded-lg bg-orange-500/10">
                        <CheckCircle className="h-5 w-5 text-green-500 mt-0.5" />
                        <div>
                          <p className="font-medium">ML Ready</p>
                          <p className="text-sm text-muted-foreground">Direct access for machine learning workloads</p>
                        </div>
                      </div>
                    </div>
                    <div className="p-4 rounded-lg border">
                      <p className="text-sm font-medium mb-2">Recommended Settings</p>
                      <ul className="text-sm text-muted-foreground space-y-1">
                        <li>Partition by: timestamp (daily)</li>
                        <li>Checkpoint interval: 1 minute</li>
                        <li>File format: Parquet</li>
                        <li>Compression: Snappy</li>
                      </ul>
                    </div>
                  </CardContent>
                </Card>
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <BarChart3 className="h-5 w-5 text-orange-500" />
                      Power BI Real-time Dataset
                    </CardTitle>
                    <CardDescription>Live dashboards and visualizations</CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div className="grid grid-cols-2 gap-4">
                      <div className="p-3 rounded-lg border text-center">
                        <p className="text-2xl font-bold text-orange-600">1M</p>
                        <p className="text-xs text-muted-foreground">Rows limit</p>
                      </div>
                      <div className="p-3 rounded-lg border text-center">
                        <p className="text-2xl font-bold text-orange-600">5s</p>
                        <p className="text-xs text-muted-foreground">Refresh rate</p>
                      </div>
                    </div>
                    <div className="p-4 rounded-lg bg-amber-500/10">
                      <div className="flex items-start gap-2">
                        <AlertTriangle className="h-5 w-5 text-amber-500 mt-0.5" />
                        <div>
                          <p className="font-medium text-amber-700">Considerations</p>
                          <ul className="text-sm text-muted-foreground mt-1 space-y-1">
                            <li>Row limits apply to streaming datasets</li>
                            <li>Use aggregations to reduce data volume</li>
                            <li>Consider KQL for large-scale dashboards</li>
                          </ul>
                        </div>
                      </div>
                    </div>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <Zap className="h-5 w-5 text-orange-500" />
                      Reflex (Data Activator)
                    </CardTitle>
                    <CardDescription>Event-driven actions and alerts</CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div className="space-y-3">
                      <div className="flex items-start gap-3 p-3 rounded-lg border">
                        <Activity className="h-5 w-5 text-orange-500 mt-0.5" />
                        <div>
                          <p className="font-medium">Threshold Alerts</p>
                          <p className="text-sm text-muted-foreground">Trigger when metrics exceed limits</p>
                        </div>
                      </div>
                      <div className="flex items-start gap-3 p-3 rounded-lg border">
                        <TrendingUp className="h-5 w-5 text-orange-500 mt-0.5" />
                        <div>
                          <p className="font-medium">Anomaly Detection</p>
                          <p className="text-sm text-muted-foreground">AI-powered pattern recognition</p>
                        </div>
                      </div>
                      <div className="flex items-start gap-3 p-3 rounded-lg border">
                        <ExternalLink className="h-5 w-5 text-orange-500 mt-0.5" />
                        <div>
                          <p className="font-medium">Automated Actions</p>
                          <p className="text-sm text-muted-foreground">Email, Teams, Power Automate flows</p>
                        </div>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              </div>
            </TabsContent>

            <TabsContent value="monitoring" className="space-y-6">
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Gauge className="h-5 w-5 text-orange-500" />
                    Stream Health Monitoring
                  </CardTitle>
                  <CardDescription>Key metrics to monitor for streaming pipelines</CardDescription>
                </CardHeader>
                <CardContent>
                  <ScrollArea className="h-[350px]">
                    <div className="rounded-md border">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Metric</TableHead>
                            <TableHead>Description</TableHead>
                            <TableHead>Threshold</TableHead>
                            <TableHead>Recommended Action</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {monitoringMetrics.map((metric) => (
                            <TableRow key={metric.name} data-testid={`row-metric-${metric.name.toLowerCase().replace(/\s+/g, '-')}`}>
                              <TableCell className="font-medium">{metric.name}</TableCell>
                              <TableCell className="text-sm text-muted-foreground">{metric.description}</TableCell>
                              <TableCell>
                                <Badge variant="secondary" className="bg-orange-500/10 text-orange-600">
                                  {metric.threshold}
                                </Badge>
                              </TableCell>
                              <TableCell className="text-sm">{metric.action}</TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  </ScrollArea>
                </CardContent>
              </Card>

              <div className="grid gap-4 md:grid-cols-3">
                <Card>
                  <CardHeader>
                    <CardTitle className="text-base flex items-center gap-2">
                      <TrendingUp className="h-5 w-5 text-orange-500" />
                      Throughput Metrics
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    <div className="p-3 rounded-lg border">
                      <div className="flex justify-between mb-1">
                        <span className="text-sm">Events/Second</span>
                        <span className="text-sm font-medium text-orange-600">12,450</span>
                      </div>
                      <div className="h-2 bg-muted rounded-full overflow-hidden">
                        <div className="h-full bg-orange-500" style={{ width: "62%" }} />
                      </div>
                    </div>
                    <div className="p-3 rounded-lg border">
                      <div className="flex justify-between mb-1">
                        <span className="text-sm">MB/Second</span>
                        <span className="text-sm font-medium text-orange-600">45.2</span>
                      </div>
                      <div className="h-2 bg-muted rounded-full overflow-hidden">
                        <div className="h-full bg-orange-500" style={{ width: "45%" }} />
                      </div>
                    </div>
                    <div className="p-3 rounded-lg border">
                      <div className="flex justify-between mb-1">
                        <span className="text-sm">Batches/Minute</span>
                        <span className="text-sm font-medium text-orange-600">180</span>
                      </div>
                      <div className="h-2 bg-muted rounded-full overflow-hidden">
                        <div className="h-full bg-orange-500" style={{ width: "90%" }} />
                      </div>
                    </div>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle className="text-base flex items-center gap-2">
                      <Timer className="h-5 w-5 text-orange-500" />
                      Latency Tracking
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    <div className="p-3 rounded-lg border">
                      <div className="flex justify-between mb-1">
                        <span className="text-sm">P50 Latency</span>
                        <span className="text-sm font-medium text-green-600">120ms</span>
                      </div>
                    </div>
                    <div className="p-3 rounded-lg border">
                      <div className="flex justify-between mb-1">
                        <span className="text-sm">P95 Latency</span>
                        <span className="text-sm font-medium text-amber-600">450ms</span>
                      </div>
                    </div>
                    <div className="p-3 rounded-lg border">
                      <div className="flex justify-between mb-1">
                        <span className="text-sm">P99 Latency</span>
                        <span className="text-sm font-medium text-orange-600">890ms</span>
                      </div>
                    </div>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle className="text-base flex items-center gap-2">
                      <AlertCircle className="h-5 w-5 text-orange-500" />
                      Error Rates
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    <div className="p-3 rounded-lg border">
                      <div className="flex justify-between mb-1">
                        <span className="text-sm">Failed Events</span>
                        <span className="text-sm font-medium text-green-600">0.02%</span>
                      </div>
                    </div>
                    <div className="p-3 rounded-lg border">
                      <div className="flex justify-between mb-1">
                        <span className="text-sm">Retried Events</span>
                        <span className="text-sm font-medium text-amber-600">0.15%</span>
                      </div>
                    </div>
                    <div className="p-3 rounded-lg border">
                      <div className="flex justify-between mb-1">
                        <span className="text-sm">Dead Letter Queue</span>
                        <span className="text-sm font-medium text-green-600">0</span>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              </div>

              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <AlertTriangle className="h-5 w-5 text-orange-500" />
                    Error Handling Patterns
                  </CardTitle>
                  <CardDescription>Best practices for production streaming pipelines</CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="grid gap-4 md:grid-cols-2">
                    <div className="space-y-4">
                      <h4 className="font-medium flex items-center gap-2">
                        <CheckCircle className="h-4 w-4 text-green-500" />
                        Do's
                      </h4>
                      <ul className="space-y-2 text-sm">
                        <li className="flex items-start gap-2">
                          <div className="h-1.5 w-1.5 rounded-full bg-green-500 mt-1.5" />
                          Implement dead letter queues for failed events
                        </li>
                        <li className="flex items-start gap-2">
                          <div className="h-1.5 w-1.5 rounded-full bg-green-500 mt-1.5" />
                          Use exponential backoff for retry logic
                        </li>
                        <li className="flex items-start gap-2">
                          <div className="h-1.5 w-1.5 rounded-full bg-green-500 mt-1.5" />
                          Set up alerts for watermark delays
                        </li>
                        <li className="flex items-start gap-2">
                          <div className="h-1.5 w-1.5 rounded-full bg-green-500 mt-1.5" />
                          Monitor checkpoint frequency and lag
                        </li>
                        <li className="flex items-start gap-2">
                          <div className="h-1.5 w-1.5 rounded-full bg-green-500 mt-1.5" />
                          Validate schema at ingestion point
                        </li>
                      </ul>
                    </div>
                    <div className="space-y-4">
                      <h4 className="font-medium flex items-center gap-2">
                        <AlertCircle className="h-4 w-4 text-red-500" />
                        Don'ts
                      </h4>
                      <ul className="space-y-2 text-sm">
                        <li className="flex items-start gap-2">
                          <div className="h-1.5 w-1.5 rounded-full bg-red-500 mt-1.5" />
                          Ignore failed events without logging
                        </li>
                        <li className="flex items-start gap-2">
                          <div className="h-1.5 w-1.5 rounded-full bg-red-500 mt-1.5" />
                          Use synchronous calls in transformations
                        </li>
                        <li className="flex items-start gap-2">
                          <div className="h-1.5 w-1.5 rounded-full bg-red-500 mt-1.5" />
                          Process events without idempotency
                        </li>
                        <li className="flex items-start gap-2">
                          <div className="h-1.5 w-1.5 rounded-full bg-red-500 mt-1.5" />
                          Skip monitoring for low-volume streams
                        </li>
                        <li className="flex items-start gap-2">
                          <div className="h-1.5 w-1.5 rounded-full bg-red-500 mt-1.5" />
                          Assume infinite processing capacity
                        </li>
                      </ul>
                    </div>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Scale className="h-5 w-5 text-orange-500" />
                    Scaling Considerations
                  </CardTitle>
                  <CardDescription>Guidelines for scaling streaming workloads</CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="grid gap-4 md:grid-cols-3">
                    <div className="p-4 rounded-lg border">
                      <div className="flex items-center gap-2 mb-3">
                        <Server className="h-5 w-5 text-orange-500" />
                        <span className="font-medium">Horizontal Scaling</span>
                      </div>
                      <p className="text-sm text-muted-foreground mb-3">
                        Add more partitions to increase parallelism
                      </p>
                      <div className="space-y-2 text-sm">
                        <div className="flex justify-between">
                          <span>Partitions</span>
                          <Badge variant="secondary">4 - 32</Badge>
                        </div>
                        <div className="flex justify-between">
                          <span>Throughput/Partition</span>
                          <Badge variant="secondary">1 MB/s</Badge>
                        </div>
                      </div>
                    </div>
                    <div className="p-4 rounded-lg border">
                      <div className="flex items-center gap-2 mb-3">
                        <Gauge className="h-5 w-5 text-orange-500" />
                        <span className="font-medium">Capacity Units</span>
                      </div>
                      <p className="text-sm text-muted-foreground mb-3">
                        Scale processing power with CUs
                      </p>
                      <div className="space-y-2 text-sm">
                        <div className="flex justify-between">
                          <span>Min CUs</span>
                          <Badge variant="secondary">1</Badge>
                        </div>
                        <div className="flex justify-between">
                          <span>Max CUs</span>
                          <Badge variant="secondary">Auto</Badge>
                        </div>
                      </div>
                    </div>
                    <div className="p-4 rounded-lg border">
                      <div className="flex items-center gap-2 mb-3">
                        <Clock className="h-5 w-5 text-orange-500" />
                        <span className="font-medium">Retention</span>
                      </div>
                      <p className="text-sm text-muted-foreground mb-3">
                        Configure event retention period
                      </p>
                      <div className="space-y-2 text-sm">
                        <div className="flex justify-between">
                          <span>Min Retention</span>
                          <Badge variant="secondary">1 day</Badge>
                        </div>
                        <div className="flex justify-between">
                          <span>Max Retention</span>
                          <Badge variant="secondary">90 days</Badge>
                        </div>
                      </div>
                    </div>
                  </div>
                </CardContent>
              </Card>

              <Card className="bg-gradient-to-br from-orange-500/10 to-orange-500/5">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <CheckCircle className="h-5 w-5 text-orange-500" />
                    Quick Start Checklist
                  </CardTitle>
                  <CardDescription>Get started with Fabric Eventstreams</CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="grid gap-3 md:grid-cols-2">
                    <div className="flex items-center gap-3 p-3 rounded-lg bg-background">
                      <CheckCircle className="h-5 w-5 text-green-500" />
                      <span>Create Eventstream in Fabric workspace</span>
                    </div>
                    <div className="flex items-center gap-3 p-3 rounded-lg bg-background">
                      <CheckCircle className="h-5 w-5 text-green-500" />
                      <span>Configure event source connection</span>
                    </div>
                    <div className="flex items-center gap-3 p-3 rounded-lg bg-background">
                      <CheckCircle className="h-5 w-5 text-green-500" />
                      <span>Define transformations and filters</span>
                    </div>
                    <div className="flex items-center gap-3 p-3 rounded-lg bg-background">
                      <CheckCircle className="h-5 w-5 text-green-500" />
                      <span>Set up destination (KQL/Lakehouse)</span>
                    </div>
                    <div className="flex items-center gap-3 p-3 rounded-lg bg-background">
                      <CheckCircle className="h-5 w-5 text-green-500" />
                      <span>Configure monitoring and alerts</span>
                    </div>
                    <div className="flex items-center gap-3 p-3 rounded-lg bg-background">
                      <CheckCircle className="h-5 w-5 text-green-500" />
                      <span>Test with sample data before production</span>
                    </div>
                  </div>
                </CardContent>
              </Card>
            </TabsContent>
          </Tabs>
        </>
      )}
    </div>
  );
}

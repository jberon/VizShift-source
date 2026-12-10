import { useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Users, Wrench, Handshake, CheckCircle, ArrowRight, Star, Zap, Shield, Clock, DollarSign, HeadphonesIcon, BookOpen, Rocket, Building } from "lucide-react";
import { useDemoMode } from "@/contexts/DemoModeContext";

export default function EngagementModel() {
  const { isDemoMode } = useDemoMode();
  const [selectedModel, setSelectedModel] = useState<string | null>(null);

  const engagementModels = [
    {
      id: "self-service",
      name: "Self-Service",
      tagline: "Your team drives the migration",
      icon: Wrench,
      color: "blue",
      price: "License-based",
      bestFor: "Teams with Qlik & Power BI expertise",
      description: "License VizShift and execute your migration independently. Perfect for organizations with experienced BI teams who want full control.",
      features: [
        { name: "Full platform access", included: true },
        { name: "Metadata harvester tools", included: true },
        { name: "Automated conversion engine", included: true },
        { name: "Runbook generation", included: true },
        { name: "Documentation & guides", included: true },
        { name: "Community support", included: true },
        { name: "Email support (48hr)", included: true },
        { name: "Dedicated consultant", included: false },
        { name: "Custom development", included: false },
        { name: "On-site training", included: false },
      ],
    },
    {
      id: "expert-assisted",
      name: "Expert-Assisted",
      tagline: "We guide your migration journey",
      icon: HeadphonesIcon,
      color: "green",
      price: "Engagement-based",
      bestFor: "Organizations needing confidence and speed",
      recommended: true,
      description: "Our migration experts work alongside your team to ensure success. From assessment through go-live, we're with you every step.",
      features: [
        { name: "Full platform access", included: true },
        { name: "Metadata harvester tools", included: true },
        { name: "Automated conversion engine", included: true },
        { name: "Runbook generation", included: true },
        { name: "Documentation & guides", included: true },
        { name: "Priority support (4hr)", included: true },
        { name: "Dedicated consultant", included: true },
        { name: "Migration assessment", included: true },
        { name: "UAT support", included: true },
        { name: "Production readiness review", included: true },
      ],
    },
    {
      id: "partner",
      name: "Partner Program",
      tagline: "Enable your consulting practice",
      icon: Handshake,
      color: "purple",
      price: "Partnership",
      bestFor: "System integrators & consultancies",
      description: "White-label VizShift for your clients. Expand your service offerings with our migration technology and training.",
      features: [
        { name: "Full platform access", included: true },
        { name: "White-label options", included: true },
        { name: "Partner portal access", included: true },
        { name: "Co-marketing opportunities", included: true },
        { name: "Certification training", included: true },
        { name: "Dedicated partner manager", included: true },
        { name: "Volume licensing", included: true },
        { name: "Priority roadmap input", included: true },
        { name: "Lead referrals", included: true },
        { name: "Partner events access", included: true },
      ],
    },
  ];

  const comparisonMetrics = [
    { metric: "Time to First Migration", selfService: "2-4 weeks", expertAssisted: "1-2 weeks", partner: "Varies" },
    { metric: "Risk Level", selfService: "Medium", expertAssisted: "Low", partner: "Low" },
    { metric: "Team Requirement", selfService: "3-5 FTEs", expertAssisted: "1-2 FTEs", partner: "Your consultants" },
    { metric: "Support Response", selfService: "48 hours", expertAssisted: "4 hours", partner: "4 hours" },
    { metric: "Training Included", selfService: "Self-paced", expertAssisted: "Live sessions", partner: "Certification" },
  ];

  const successStories = [
    { company: "Regional Healthcare System", model: "Expert-Assisted", apps: 450, timeline: "6 months", savings: "$2.1M" },
    { company: "Global Insurance Provider", model: "Self-Service", apps: 280, timeline: "8 months", savings: "$1.4M" },
    { company: "Analytics Consulting Firm", model: "Partner", apps: "1,200+", timeline: "Ongoing", savings: "New revenue stream" },
  ];

  const getColorClass = (color: string) => {
    switch (color) {
      case "blue": return "text-blue-500 bg-blue-500/10";
      case "green": return "text-green-500 bg-green-500/10";
      case "purple": return "text-purple-500 bg-purple-500/10";
      default: return "text-primary bg-primary/10";
    }
  };

  return (
    <div className="p-6 space-y-6">
      <div className="text-center max-w-3xl mx-auto">
        <h1 className="text-3xl font-bold mb-3">Choose Your Migration Path</h1>
        <p className="text-lg text-muted-foreground">
          Flexible engagement options for every organization. Whether you want to drive your own migration or need expert guidance, we have you covered.
        </p>
      </div>

      <Tabs defaultValue="models" className="space-y-6">
        <TabsList className="grid w-full max-w-md mx-auto grid-cols-3">
          <TabsTrigger value="models" data-testid="tab-models">Models</TabsTrigger>
          <TabsTrigger value="compare" data-testid="tab-compare">Compare</TabsTrigger>
          <TabsTrigger value="success" data-testid="tab-success">Success Stories</TabsTrigger>
        </TabsList>

        <TabsContent value="models" className="space-y-6">
          <div className="grid grid-cols-3 gap-6">
            {engagementModels.map((model) => (
              <Card 
                key={model.id} 
                className={`relative cursor-pointer hover-elevate ${selectedModel === model.id ? "ring-2 ring-primary" : ""}`}
                onClick={() => setSelectedModel(model.id)}
                data-testid={`model-${model.id}`}
              >
                {model.recommended && (
                  <div className="absolute -top-3 left-1/2 -translate-x-1/2">
                    <Badge className="bg-green-500 text-white">
                      <Star className="h-3 w-3 mr-1" />
                      Recommended
                    </Badge>
                  </div>
                )}
                <CardHeader className="text-center pt-8">
                  <div className={`w-16 h-16 rounded-full ${getColorClass(model.color)} mx-auto mb-4 flex items-center justify-center`}>
                    <model.icon className="h-8 w-8" />
                  </div>
                  <CardTitle className="text-xl">{model.name}</CardTitle>
                  <CardDescription>{model.tagline}</CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="text-center mb-4">
                    <Badge variant="outline" className="text-lg px-4 py-1">{model.price}</Badge>
                  </div>
                  <p className="text-sm text-muted-foreground text-center mb-4">{model.description}</p>
                  <div className="bg-muted/50 rounded-lg p-3 text-center mb-4">
                    <p className="text-xs text-muted-foreground">Best For</p>
                    <p className="text-sm font-medium">{model.bestFor}</p>
                  </div>
                  <div className="space-y-2">
                    {model.features.slice(0, 6).map((feature, i) => (
                      <div key={i} className="flex items-center gap-2 text-sm">
                        <CheckCircle className={`h-4 w-4 ${feature.included ? "text-green-500" : "text-muted-foreground"}`} />
                        <span className={feature.included ? "" : "text-muted-foreground line-through"}>{feature.name}</span>
                      </div>
                    ))}
                  </div>
                  <Button className="w-full mt-6" variant={model.recommended ? "default" : "outline"}>
                    Learn More
                    <ArrowRight className="h-4 w-4 ml-2" />
                  </Button>
                </CardContent>
              </Card>
            ))}
          </div>

          {selectedModel && (
            <Card>
              <CardHeader>
                <CardTitle>
                  {engagementModels.find(m => m.id === selectedModel)?.name} - Full Feature List
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-2 gap-3">
                  {engagementModels.find(m => m.id === selectedModel)?.features.map((feature, i) => (
                    <div key={i} className="flex items-center gap-2 p-2 rounded-lg bg-muted/50">
                      <CheckCircle className={`h-4 w-4 ${feature.included ? "text-green-500" : "text-muted-foreground"}`} />
                      <span className={feature.included ? "" : "text-muted-foreground"}>{feature.name}</span>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          )}
        </TabsContent>

        <TabsContent value="compare" className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Model Comparison</CardTitle>
              <CardDescription>Compare features across engagement models</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead>
                    <tr className="border-b">
                      <th className="text-left p-3">Metric</th>
                      <th className="text-center p-3">
                        <div className="flex items-center justify-center gap-2">
                          <Wrench className="h-4 w-4 text-blue-500" />
                          Self-Service
                        </div>
                      </th>
                      <th className="text-center p-3">
                        <div className="flex items-center justify-center gap-2">
                          <HeadphonesIcon className="h-4 w-4 text-green-500" />
                          Expert-Assisted
                        </div>
                      </th>
                      <th className="text-center p-3">
                        <div className="flex items-center justify-center gap-2">
                          <Handshake className="h-4 w-4 text-purple-500" />
                          Partner
                        </div>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {comparisonMetrics.map((row, i) => (
                      <tr key={i} className="border-b">
                        <td className="p-3 font-medium">{row.metric}</td>
                        <td className="p-3 text-center">{row.selfService}</td>
                        <td className="p-3 text-center bg-green-500/5">{row.expertAssisted}</td>
                        <td className="p-3 text-center">{row.partner}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>

          <div className="grid grid-cols-4 gap-4">
            <Card>
              <CardContent className="pt-6 text-center">
                <Clock className="h-8 w-8 text-blue-500 mx-auto mb-2" />
                <p className="font-bold text-2xl">70%</p>
                <p className="text-sm text-muted-foreground">Faster Migration</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="pt-6 text-center">
                <DollarSign className="h-8 w-8 text-green-500 mx-auto mb-2" />
                <p className="font-bold text-2xl">50%</p>
                <p className="text-sm text-muted-foreground">Cost Reduction</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="pt-6 text-center">
                <Zap className="h-8 w-8 text-orange-500 mx-auto mb-2" />
                <p className="font-bold text-2xl">70%+</p>
                <p className="text-sm text-muted-foreground">Automation Rate</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="pt-6 text-center">
                <Shield className="h-8 w-8 text-purple-500 mx-auto mb-2" />
                <p className="font-bold text-2xl">100%</p>
                <p className="text-sm text-muted-foreground">Self-Hosted</p>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="success" className="space-y-6">
          <div className="grid grid-cols-3 gap-6">
            {successStories.map((story, i) => (
              <Card key={i}>
                <CardHeader>
                  <div className="flex items-center gap-2 mb-2">
                    <Building className="h-5 w-5 text-muted-foreground" />
                    <Badge variant="outline">{story.model}</Badge>
                  </div>
                  <CardTitle className="text-lg">{story.company}</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="grid grid-cols-3 gap-4 text-center">
                    <div>
                      <p className="text-2xl font-bold text-primary">{story.apps}</p>
                      <p className="text-xs text-muted-foreground">Apps Migrated</p>
                    </div>
                    <div>
                      <p className="text-2xl font-bold text-primary">{story.timeline}</p>
                      <p className="text-xs text-muted-foreground">Timeline</p>
                    </div>
                    <div>
                      <p className="text-2xl font-bold text-green-500">{story.savings}</p>
                      <p className="text-xs text-muted-foreground">Savings</p>
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>

          <Card className="bg-gradient-to-r from-primary/10 to-primary/5">
            <CardContent className="pt-6">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-xl font-bold mb-2">Ready to Start Your Migration?</h3>
                  <p className="text-muted-foreground">
                    Schedule a consultation to discuss which engagement model is right for your organization.
                  </p>
                </div>
                <div className="flex gap-3">
                  <Button variant="outline" data-testid="button-calculate-roi">
                    <DollarSign className="h-4 w-4 mr-2" />
                    Calculate ROI
                  </Button>
                  <Button data-testid="button-schedule-consultation">
                    <Rocket className="h-4 w-4 mr-2" />
                    Schedule Consultation
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}

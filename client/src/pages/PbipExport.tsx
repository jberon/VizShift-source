import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  FileCode,
  FolderGit2,
  Download,
  CheckCircle,
  FileText,
  Layers,
  GitBranch,
  Package,
  Settings,
  ArrowRight,
  FolderTree,
} from "lucide-react";
import { useDemoMode } from "@/contexts/DemoModeContext";
import { useToast } from "@/hooks/use-toast";
import { Link } from "wouter";
import type { ConversionJob } from "@shared/schema";

function seededRandom(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return s / 0x7fffffff;
  };
}

interface PbipProject {
  name: string;
  reports: string[];
  semanticModels: string[];
  dataSources: string[];
  status: "ready" | "converting" | "pending";
}

export default function PbipExport() {
  const { isDemoMode } = useDemoMode();
  const { toast } = useToast();
  const [selectedFormat, setSelectedFormat] = useState<"pbix" | "pbip">("pbip");
  const [selectedProjects, setSelectedProjects] = useState<string[]>([]);
  const [activeTab, setActiveTab] = useState("export");
  
  const { data: jobs = [] } = useQuery<ConversionJob[]>({
    queryKey: ["/api/jobs"],
  });
  
  if (!isDemoMode) {
    return (
      <div className="p-6 space-y-6">
        <div className="flex items-center gap-3">
          <FolderGit2 className="h-8 w-8 text-primary" />
          <div>
            <h1 className="text-2xl font-bold">PBIP Export</h1>
            <p className="text-muted-foreground">Export Power BI projects in Git-friendly PBIP format</p>
          </div>
        </div>
        
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-12">
            <FolderGit2 className="h-12 w-12 text-muted-foreground mb-4" />
            <h3 className="text-lg font-semibold mb-2">Enable Demo Mode</h3>
            <p className="text-muted-foreground text-center max-w-md">
              Enable demo mode to see PBIP export options for Git-friendly Power BI project format.
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }
  
  const random = seededRandom(11111);
  const projects: PbipProject[] = jobs.slice(0, 8).map(job => ({
    name: job.name.replace(/\.(qvd|qvw|qvf)$/i, ""),
    reports: [`${job.name.split(".")[0]}_Report.pbir`],
    semanticModels: [`${job.name.split(".")[0]}_Model.pbism`],
    dataSources: [`SQL_Server_${Math.floor(random() * 3) + 1}`, `Azure_Blob_${Math.floor(random() * 2) + 1}`].slice(0, Math.floor(random() * 2) + 1),
    status: job.status === "completed" ? "ready" : job.status === "converting" ? "converting" : "pending"
  }));
  
  const toggleProject = (name: string) => {
    setSelectedProjects(prev => 
      prev.includes(name) ? prev.filter(p => p !== name) : [...prev, name]
    );
  };
  
  const readyProjects = projects.filter(p => p.status === "ready");
  
  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <FolderGit2 className="h-8 w-8 text-primary" />
          <div>
            <h1 className="text-2xl font-bold">PBIP Export</h1>
            <p className="text-muted-foreground">Export Power BI projects in Git-friendly PBIP format</p>
          </div>
        </div>
        
        <Button
          disabled={selectedProjects.length === 0}
          onClick={() =>
            toast({
              title: "Roadmap preview — disk export isn't wired here yet",
              description: (
                <span>
                  This page previews the Git-friendly PBIP layout. Download
                  real conversion artifacts from the{" "}
                  <Link href="/queue" className="underline font-medium">
                    Migration Queue
                  </Link>{" "}
                  row actions.
                </span>
              ),
            })
          }
          data-testid="button-export-selected"
        >
          <Download className="h-4 w-4 mr-2" />
          Export {selectedProjects.length > 0 ? `(${selectedProjects.length})` : "Selected"}
        </Button>
      </div>
      
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Ready for Export</p>
                <p className="text-3xl font-bold text-green-600" data-testid="text-ready-count">{readyProjects.length}</p>
              </div>
              <div className="h-12 w-12 rounded-full bg-green-500/10 flex items-center justify-center">
                <CheckCircle className="h-6 w-6 text-green-600" />
              </div>
            </div>
          </CardContent>
        </Card>
        
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Total Projects</p>
                <p className="text-3xl font-bold">{projects.length}</p>
              </div>
              <div className="h-12 w-12 rounded-full bg-primary/10 flex items-center justify-center">
                <Package className="h-6 w-6 text-primary" />
              </div>
            </div>
          </CardContent>
        </Card>
        
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Format</p>
                <p className="text-3xl font-bold text-blue-600">{selectedFormat.toUpperCase()}</p>
              </div>
              <div className="h-12 w-12 rounded-full bg-blue-500/10 flex items-center justify-center">
                <FileCode className="h-6 w-6 text-blue-600" />
              </div>
            </div>
          </CardContent>
        </Card>
        
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Selected</p>
                <p className="text-3xl font-bold">{selectedProjects.length}</p>
              </div>
              <div className="h-12 w-12 rounded-full bg-purple-500/10 flex items-center justify-center">
                <Layers className="h-6 w-6 text-purple-600" />
              </div>
            </div>
          </CardContent>
        </Card>
      </div>
      
      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList>
          <TabsTrigger value="export" data-testid="tab-export">Export Options</TabsTrigger>
          <TabsTrigger value="structure" data-testid="tab-structure">PBIP Structure</TabsTrigger>
          <TabsTrigger value="comparison" data-testid="tab-comparison">PBIX vs PBIP</TabsTrigger>
        </TabsList>
        
        <TabsContent value="export" className="mt-4 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <Card className="md:col-span-1">
              <CardHeader>
                <CardTitle>Export Format</CardTitle>
                <CardDescription>Choose output format for Power BI projects</CardDescription>
              </CardHeader>
              <CardContent>
                <RadioGroup value={selectedFormat} onValueChange={(v) => setSelectedFormat(v as "pbix" | "pbip")}>
                  <div className="flex items-start space-x-3 p-4 border rounded-lg mb-3">
                    <RadioGroupItem value="pbip" id="pbip" />
                    <div className="flex-1">
                      <Label htmlFor="pbip" className="font-medium flex items-center gap-2">
                        <FolderGit2 className="h-4 w-4 text-green-600" />
                        PBIP Format
                        <Badge className="bg-green-500/10 text-green-600">Recommended</Badge>
                      </Label>
                      <p className="text-sm text-muted-foreground mt-1">
                        Power BI Project format. Git-friendly, text-based files for version control and collaboration.
                      </p>
                    </div>
                  </div>
                  <div className="flex items-start space-x-3 p-4 border rounded-lg">
                    <RadioGroupItem value="pbix" id="pbix" />
                    <div className="flex-1">
                      <Label htmlFor="pbix" className="font-medium flex items-center gap-2">
                        <FileText className="h-4 w-4 text-blue-600" />
                        PBIX Format
                      </Label>
                      <p className="text-sm text-muted-foreground mt-1">
                        Traditional binary format. Single file, not ideal for version control.
                      </p>
                    </div>
                  </div>
                </RadioGroup>
              </CardContent>
            </Card>
            
            <Card className="md:col-span-2">
              <CardHeader>
                <CardTitle>Select Projects</CardTitle>
                <CardDescription>Choose which projects to export</CardDescription>
              </CardHeader>
              <CardContent>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-12"></TableHead>
                      <TableHead>Project Name</TableHead>
                      <TableHead>Reports</TableHead>
                      <TableHead>Models</TableHead>
                      <TableHead>Status</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {projects.map((project) => (
                      <TableRow key={project.name}>
                        <TableCell>
                          <Checkbox
                            checked={selectedProjects.includes(project.name)}
                            onCheckedChange={() => toggleProject(project.name)}
                            disabled={project.status !== "ready"}
                            data-testid={`checkbox-${project.name}`}
                          />
                        </TableCell>
                        <TableCell className="font-medium">{project.name}</TableCell>
                        <TableCell>{project.reports.length}</TableCell>
                        <TableCell>{project.semanticModels.length}</TableCell>
                        <TableCell>
                          {project.status === "ready" ? (
                            <Badge className="bg-green-500/10 text-green-600">Ready</Badge>
                          ) : project.status === "converting" ? (
                            <Badge className="bg-blue-500/10 text-blue-600">Converting</Badge>
                          ) : (
                            <Badge variant="secondary">Pending</Badge>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </div>
        </TabsContent>
        
        <TabsContent value="structure" className="mt-4">
          <Card>
            <CardHeader>
              <CardTitle>PBIP Project Structure</CardTitle>
              <CardDescription>Power BI Project folder layout for Git version control</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="font-mono text-sm space-y-1 bg-muted/50 p-4 rounded-lg">
                  <div className="flex items-center gap-2">
                    <FolderTree className="h-4 w-4 text-blue-500" />
                    <span className="font-semibold">MyProject.pbip/</span>
                  </div>
                  <div className="pl-6 space-y-1">
                    <div className="text-muted-foreground">├── .pbip</div>
                    <div className="flex items-center gap-1">
                      <span>├── MyProject.Report/</span>
                    </div>
                    <div className="pl-4 space-y-1 text-muted-foreground">
                      <div>│   ├── definition.pbir</div>
                      <div>│   ├── report.json</div>
                      <div>│   ├── pages/</div>
                      <div className="pl-4">
                        <div>│   │   ├── Page1.json</div>
                        <div>│   │   └── Page2.json</div>
                      </div>
                      <div>│   └── customVisuals/</div>
                    </div>
                    <div className="flex items-center gap-1">
                      <span>├── MyProject.SemanticModel/</span>
                    </div>
                    <div className="pl-4 space-y-1 text-muted-foreground">
                      <div>│   ├── definition.pbism</div>
                      <div>│   ├── model.bim</div>
                      <div>│   ├── tables/</div>
                      <div className="pl-4">
                        <div>│   │   ├── Patients.json</div>
                        <div>│   │   └── Encounters.json</div>
                      </div>
                      <div>│   └── relationships.json</div>
                    </div>
                    <div className="text-muted-foreground">└── README.md</div>
                  </div>
                </div>
                
                <div className="space-y-4">
                  <div className="p-4 border rounded-lg">
                    <h4 className="font-semibold flex items-center gap-2 mb-2">
                      <GitBranch className="h-4 w-4 text-green-600" />
                      Git-Friendly Benefits
                    </h4>
                    <ul className="text-sm text-muted-foreground space-y-2">
                      <li className="flex items-center gap-2">
                        <CheckCircle className="h-3 w-3 text-green-500" />
                        Text-based JSON files for easy diff
                      </li>
                      <li className="flex items-center gap-2">
                        <CheckCircle className="h-3 w-3 text-green-500" />
                        Merge conflicts are resolvable
                      </li>
                      <li className="flex items-center gap-2">
                        <CheckCircle className="h-3 w-3 text-green-500" />
                        Track changes to individual visuals
                      </li>
                      <li className="flex items-center gap-2">
                        <CheckCircle className="h-3 w-3 text-green-500" />
                        CI/CD pipeline integration
                      </li>
                    </ul>
                  </div>
                  
                  <div className="p-4 border rounded-lg">
                    <h4 className="font-semibold flex items-center gap-2 mb-2">
                      <Settings className="h-4 w-4 text-blue-600" />
                      Developer Workflow
                    </h4>
                    <ul className="text-sm text-muted-foreground space-y-2">
                      <li className="flex items-center gap-2">
                        <CheckCircle className="h-3 w-3 text-green-500" />
                        Open in VS Code or Power BI Desktop
                      </li>
                      <li className="flex items-center gap-2">
                        <CheckCircle className="h-3 w-3 text-green-500" />
                        Automate deployments with Azure DevOps
                      </li>
                      <li className="flex items-center gap-2">
                        <CheckCircle className="h-3 w-3 text-green-500" />
                        Deploy to Fabric workspaces via Git
                      </li>
                    </ul>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
        
        <TabsContent value="comparison" className="mt-4">
          <Card>
            <CardHeader>
              <CardTitle>PBIX vs PBIP Comparison</CardTitle>
              <CardDescription>Understand when to use each format</CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Feature</TableHead>
                    <TableHead className="text-center">PBIX</TableHead>
                    <TableHead className="text-center">PBIP</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  <TableRow>
                    <TableCell className="font-medium">File Format</TableCell>
                    <TableCell className="text-center">Single binary file</TableCell>
                    <TableCell className="text-center">Folder with JSON files</TableCell>
                  </TableRow>
                  <TableRow>
                    <TableCell className="font-medium">Git Version Control</TableCell>
                    <TableCell className="text-center text-red-500">Poor - Binary diff</TableCell>
                    <TableCell className="text-center text-green-500">Excellent - Text diff</TableCell>
                  </TableRow>
                  <TableRow>
                    <TableCell className="font-medium">Merge Conflicts</TableCell>
                    <TableCell className="text-center text-red-500">Not resolvable</TableCell>
                    <TableCell className="text-center text-green-500">Resolvable</TableCell>
                  </TableRow>
                  <TableRow>
                    <TableCell className="font-medium">Team Collaboration</TableCell>
                    <TableCell className="text-center text-amber-500">Limited</TableCell>
                    <TableCell className="text-center text-green-500">Full support</TableCell>
                  </TableRow>
                  <TableRow>
                    <TableCell className="font-medium">CI/CD Integration</TableCell>
                    <TableCell className="text-center text-amber-500">Requires API</TableCell>
                    <TableCell className="text-center text-green-500">Native Git sync</TableCell>
                  </TableRow>
                  <TableRow>
                    <TableCell className="font-medium">Fabric Deployment</TableCell>
                    <TableCell className="text-center text-amber-500">Manual upload</TableCell>
                    <TableCell className="text-center text-green-500">Git integration</TableCell>
                  </TableRow>
                  <TableRow>
                    <TableCell className="font-medium">Power BI Desktop</TableCell>
                    <TableCell className="text-center text-green-500">Full support</TableCell>
                    <TableCell className="text-center text-green-500">Full support</TableCell>
                  </TableRow>
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}

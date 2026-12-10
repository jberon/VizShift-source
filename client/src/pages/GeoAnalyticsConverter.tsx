import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import type { GeoAnalyticsConvertResult, GeoSourceFormat } from "@shared/analytics";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import {
  MapPin,
  Layers,
  FileCode,
  Shapes,
  Calculator,
  Copy,
  Download,
  CheckCircle2,
  AlertTriangle,
  Info,
  ArrowRight,
  ExternalLink,
  Globe,
  Map,
  Navigation,
  Hexagon,
  BarChart3,
  Flame
} from "lucide-react";

interface VisualizationMapping {
  qlikLayer: string;
  powerBIEquivalent: string;
  alternativeOptions: string[];
  featureParity: number;
  gaps: string[];
  workarounds: string[];
  notes: string;
}

interface SpatialFunction {
  qlikFunction: string;
  daxEquivalent: string;
  powerQueryEquivalent: string;
  thirdPartyOption: string;
  complexity: "Low" | "Medium" | "High";
  notes: string;
}

const visualizationMappings: VisualizationMapping[] = [
  {
    qlikLayer: "Point Layer",
    powerBIEquivalent: "ArcGIS Maps for Power BI",
    alternativeOptions: ["Azure Maps", "Mapbox Visual", "Icon Map"],
    featureParity: 85,
    gaps: ["Custom SVG markers limited", "Clustering behavior differs"],
    workarounds: ["Use Icon Map for custom markers", "Pre-aggregate data for clustering"],
    notes: "Best parity with ArcGIS. Azure Maps offers similar functionality with Microsoft integration."
  },
  {
    qlikLayer: "Area Layer",
    powerBIEquivalent: "Filled Map",
    alternativeOptions: ["Shape Map", "ArcGIS Maps", "Azure Maps"],
    featureParity: 75,
    gaps: ["Custom boundaries require TopoJSON", "Gradient fills limited", "Multi-polygon handling differs"],
    workarounds: ["Convert SHP to TopoJSON for Shape Map", "Use choropleth coloring instead of gradients"],
    notes: "Shape Map provides better custom region support. Filled Map works well for standard geographies."
  },
  {
    qlikLayer: "Line Layer",
    powerBIEquivalent: "Route Map (AppSource)",
    alternativeOptions: ["Flow Map", "ArcGIS Maps", "Custom Mapbox Visual"],
    featureParity: 60,
    gaps: ["Animated paths not native", "Route optimization missing", "Line styling options limited"],
    workarounds: ["Use third-party Flow Map visual", "Pre-calculate routes in data layer"],
    notes: "Requires AppSource visuals for full functionality. Consider Mapbox for complex routing."
  },
  {
    qlikLayer: "Density Layer",
    powerBIEquivalent: "Heat Map (via ArcGIS)",
    alternativeOptions: ["Azure Maps Heat Map", "Mapbox Heatmap"],
    featureParity: 80,
    gaps: ["Intensity calculation differs", "Color ramp customization limited"],
    workarounds: ["Adjust radius and intensity parameters", "Use custom color themes"],
    notes: "ArcGIS provides the closest experience. Azure Maps is a good Microsoft-native alternative."
  },
  {
    qlikLayer: "Chart Layer",
    powerBIEquivalent: "Small Multiples + Map",
    alternativeOptions: ["Drill-through maps", "Synoptic Panel", "Custom composite visual"],
    featureParity: 55,
    gaps: ["Overlay charts on map limited", "Position precision reduced", "Interactive linking complex"],
    workarounds: ["Use small multiples layout", "Create drill-through pages", "Consider Synoptic Panel for custom layouts"],
    notes: "Power BI handles this differently - consider redesigning the visualization approach."
  }
];

const spatialFunctions: SpatialFunction[] = [
  {
    qlikFunction: "GeoDistance(point1, point2)",
    daxEquivalent: "Custom measure with Haversine formula",
    powerQueryEquivalent: "Custom M function with Number.Sqrt, Number.Cos",
    thirdPartyOption: "Azure Maps Distance API",
    complexity: "Medium",
    notes: "Haversine formula: 2 * R * ASIN(SQRT(SIN((lat2-lat1)/2)^2 + COS(lat1)*COS(lat2)*SIN((lon2-lon1)/2)^2))"
  },
  {
    qlikFunction: "GeoWithin(point, boundary)",
    daxEquivalent: "Not directly available - requires spatial join",
    powerQueryEquivalent: "Pre-compute in data preparation",
    thirdPartyOption: "Azure Maps Spatial APIs / PostGIS",
    complexity: "High",
    notes: "Point-in-polygon testing should be done at data source level or via API calls."
  },
  {
    qlikFunction: "GeoMakePoint(lat, long)",
    daxEquivalent: "Separate Latitude/Longitude columns",
    powerQueryEquivalent: "[Latitude] & \", \" & [Longitude]",
    thirdPartyOption: "Native in most map visuals",
    complexity: "Low",
    notes: "Power BI map visuals accept separate lat/long columns directly."
  },
  {
    qlikFunction: "GeoProject(geometry, projection)",
    daxEquivalent: "Not available - use WGS84",
    powerQueryEquivalent: "Pre-convert coordinates externally",
    thirdPartyOption: "GDAL/OGR, proj4js",
    complexity: "High",
    notes: "Power BI uses WGS84 (EPSG:4326). Convert projections in ETL pipeline."
  },
  {
    qlikFunction: "GeoBoundingBox(geometry)",
    daxEquivalent: "MIN/MAX on Latitude/Longitude",
    powerQueryEquivalent: "List.Min/List.Max on coordinate columns",
    thirdPartyOption: "Turf.js, Shapely",
    complexity: "Low",
    notes: "Calculate extent using aggregate functions on coordinate columns."
  },
  {
    qlikFunction: "GeoArea(geometry)",
    daxEquivalent: "Not available - pre-calculate",
    powerQueryEquivalent: "Include area column from source",
    thirdPartyOption: "PostGIS ST_Area, Turf.js",
    complexity: "High",
    notes: "Calculate area in GIS tools and include as a data column."
  },
  {
    qlikFunction: "GeoLength(geometry)",
    daxEquivalent: "Sum of segment distances",
    powerQueryEquivalent: "List.Sum with distance calculation",
    thirdPartyOption: "PostGIS ST_Length, Turf.js",
    complexity: "Medium",
    notes: "For polylines, sum distances between consecutive points."
  },
  {
    qlikFunction: "GeoGetPolygonCenter(polygon)",
    daxEquivalent: "AVERAGE of coordinates (centroid)",
    powerQueryEquivalent: "List.Average on lat/long lists",
    thirdPartyOption: "Turf.js centroid, PostGIS ST_Centroid",
    complexity: "Medium",
    notes: "Simple centroid via averaging. True centroid requires weighted calculation."
  }
];

const dataFormatExamples = {
  wkt: {
    qlik: `POINT(-122.4194 37.7749)
LINESTRING(-122.4194 37.7749, -122.4089 37.7851)
POLYGON((-122.42 37.77, -122.41 37.77, -122.41 37.78, -122.42 37.78, -122.42 37.77))`,
    powerBI: `Latitude: 37.7749
Longitude: -122.4194

For polygons, use TopoJSON in Shape Map visual or
use Well-Known Text column with Azure Maps visual.`
  },
  geojson: {
    qlik: `{
  "type": "Feature",
  "geometry": {
    "type": "Point",
    "coordinates": [-122.4194, 37.7749]
  },
  "properties": {
    "name": "San Francisco",
    "population": 883305
  }
}`,
    powerBI: `// Power Query transformation
let
    Source = Json.Document(File.Contents("geodata.json")),
    Features = Source[features],
    Expanded = Table.FromList(Features, Splitter.SplitByNothing()),
    Properties = Table.ExpandRecordColumn(Expanded, "Column1", {"properties", "geometry"}),
    Coords = Table.AddColumn(Properties, "Longitude", each [geometry][coordinates]{0}),
    Final = Table.AddColumn(Coords, "Latitude", each [geometry][coordinates]{1})
in
    Final`
  },
  latlong: {
    qlik: `// Qlik load script
LOAD
    Location,
    GeoMakePoint(Latitude, Longitude) as GeoPoint
FROM data.csv;`,
    powerBI: `// Power BI accepts lat/long directly
// Ensure columns are:
// - Latitude: Decimal Number (-90 to 90)
// - Longitude: Decimal Number (-180 to 180)

// Power Query validation:
= Table.TransformColumnTypes(Source, {
    {"Latitude", type number},
    {"Longitude", type number}
})`
  }
};

const customShapesGuide = [
  {
    format: "KML (Keyhole Markup Language)",
    sourceUse: "Google Earth, GPS devices",
    conversionSteps: [
      "Open KML file in QGIS or use online converter",
      "Export as GeoJSON",
      "Convert GeoJSON to TopoJSON using mapshaper.org",
      "Upload TopoJSON to Power BI Shape Map"
    ],
    toolsRecommended: ["QGIS", "mapshaper.org", "ogr2ogr"]
  },
  {
    format: "SHP (Shapefile)",
    sourceUse: "ESRI products, GIS databases",
    conversionSteps: [
      "Open .shp file in mapshaper.org",
      "Simplify geometry if needed (reduce file size)",
      "Export as TopoJSON",
      "Ensure region IDs match your data",
      "Register custom map in Shape Map settings"
    ],
    toolsRecommended: ["mapshaper.org", "QGIS", "GDAL/OGR"]
  },
  {
    format: "GeoJSON",
    sourceUse: "Web APIs, modern GIS tools",
    conversionSteps: [
      "Validate GeoJSON structure (geojson.io)",
      "Convert to TopoJSON using topojson-client",
      "Optimize topology for performance",
      "Map feature IDs to data columns"
    ],
    toolsRecommended: ["topojson CLI", "mapshaper.org", "geojson.io"]
  }
];

const getParityColor = (parity: number) => {
  if (parity >= 80) return "text-green-600 dark:text-green-400";
  if (parity >= 60) return "text-yellow-600 dark:text-yellow-400";
  return "text-red-600 dark:text-red-400";
};

const getParityBadge = (parity: number) => {
  if (parity >= 80) return "bg-green-500/10 text-green-600 dark:text-green-400";
  if (parity >= 60) return "bg-yellow-500/10 text-yellow-600 dark:text-yellow-400";
  return "bg-red-500/10 text-red-600 dark:text-red-400";
};

const getComplexityBadge = (complexity: string) => {
  switch (complexity) {
    case "Low":
      return "bg-green-500/10 text-green-600 dark:text-green-400";
    case "Medium":
      return "bg-yellow-500/10 text-yellow-600 dark:text-yellow-400";
    case "High":
      return "bg-red-500/10 text-red-600 dark:text-red-400";
    default:
      return "";
  }
};

export default function GeoAnalyticsConverter() {
  const { toast } = useToast();
  const [activeTab, setActiveTab] = useState("visualization");
  const [selectedFormat, setSelectedFormat] = useState<"wkt" | "geojson" | "latlong">("wkt");
  const [inputData, setInputData] = useState("");
  const [convertedOutput, setConvertedOutput] = useState("");
  const [serverResult, setServerResult] = useState<GeoAnalyticsConvertResult | null>(null);

  const convertMutation = useMutation({
    mutationFn: async (payload: { sourceFormat: GeoSourceFormat; inputData: string }) => {
      const res = await apiRequest("POST", "/api/analytics/geoanalytics-convert", payload);
      return (await res.json()) as GeoAnalyticsConvertResult;
    },
    onSuccess: (data) => {
      setServerResult(data);
      setConvertedOutput(data.convertedData);
      toast({
        title: "Conversion complete",
        description: `${data.summary.totalGeometries} geometr${data.summary.totalGeometries === 1 ? "y" : "ies"} processed (${data.summary.pointCount} pt / ${data.summary.lineCount} ln / ${data.summary.polygonCount} poly).`,
      });
    },
    onError: (err: Error) => {
      toast({ title: "Conversion failed", description: err.message, variant: "destructive" });
    },
  });

  const handleFormatConversion = () => {
    if (!inputData.trim()) {
      toast({
        title: "No input data",
        description: "Please enter spatial data to convert",
        variant: "destructive"
      });
      return;
    }
    convertMutation.mutate({ sourceFormat: selectedFormat, inputData });
  };

  void serverResult;
  void convertMutation.isPending;

  const copyToClipboard = (text: string, type: string) => {
    navigator.clipboard.writeText(text);
    toast({
      title: "Copied to clipboard",
      description: `${type} copied successfully`
    });
  };

  const downloadCode = (code: string, filename: string) => {
    const blob = new Blob([code], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="container mx-auto p-6 max-w-7xl">
      <div className="mb-8">
        <div className="flex items-center gap-3 mb-2">
          <Globe className="h-8 w-8 text-violet-500" />
          <h1 className="text-3xl font-bold" data-testid="text-page-title">GeoAnalytics Extension Converter</h1>
          <Badge variant="default" className="bg-violet-500">Spatial Migration</Badge>
        </div>
        <p className="text-muted-foreground text-lg">
          Migrate Qlik GeoAnalytics spatial visualizations to Power BI map equivalents
        </p>
      </div>

      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-6">
        <TabsList className="grid w-full grid-cols-4 lg:w-auto lg:inline-grid gap-1">
          <TabsTrigger value="visualization" className="gap-2" data-testid="tab-visualization">
            <Layers className="h-4 w-4" />
            <span className="hidden sm:inline">Visualization Mapping</span>
            <span className="sm:hidden">Visuals</span>
          </TabsTrigger>
          <TabsTrigger value="dataformat" className="gap-2" data-testid="tab-dataformat">
            <FileCode className="h-4 w-4" />
            <span className="hidden sm:inline">Data Format Converter</span>
            <span className="sm:hidden">Formats</span>
          </TabsTrigger>
          <TabsTrigger value="customshapes" className="gap-2" data-testid="tab-customshapes">
            <Shapes className="h-4 w-4" />
            <span className="hidden sm:inline">Custom Shapes</span>
            <span className="sm:hidden">Shapes</span>
          </TabsTrigger>
          <TabsTrigger value="functions" className="gap-2" data-testid="tab-functions">
            <Calculator className="h-4 w-4" />
            <span className="hidden sm:inline">Spatial Functions</span>
            <span className="sm:hidden">Functions</span>
          </TabsTrigger>
        </TabsList>

        <TabsContent value="visualization" className="space-y-6">
          <Card className="border-violet-500/20">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Map className="h-5 w-5 text-violet-500" />
                Qlik GeoAnalytics to Power BI Layer Mapping
              </CardTitle>
              <CardDescription>
                Compare Qlik layer types with their Power BI equivalents, including feature parity and workarounds
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ScrollArea className="h-[600px]">
                <div className="space-y-6">
                  {visualizationMappings.map((mapping, index) => (
                    <Card key={index} className="bg-violet-500/5 border-violet-500/10" data-testid={`card-mapping-${index}`}>
                      <CardHeader className="pb-3">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <CardTitle className="text-lg flex items-center gap-2">
                            {mapping.qlikLayer === "Point Layer" && <MapPin className="h-5 w-5 text-violet-500" />}
                            {mapping.qlikLayer === "Area Layer" && <Hexagon className="h-5 w-5 text-violet-500" />}
                            {mapping.qlikLayer === "Line Layer" && <Navigation className="h-5 w-5 text-violet-500" />}
                            {mapping.qlikLayer === "Density Layer" && <Flame className="h-5 w-5 text-violet-500" />}
                            {mapping.qlikLayer === "Chart Layer" && <BarChart3 className="h-5 w-5 text-violet-500" />}
                            {mapping.qlikLayer}
                            <ArrowRight className="h-4 w-4 text-muted-foreground" />
                            <span className="text-violet-600 dark:text-violet-400">{mapping.powerBIEquivalent}</span>
                          </CardTitle>
                          <Badge className={getParityBadge(mapping.featureParity)} data-testid={`badge-parity-${index}`}>
                            {mapping.featureParity}% Feature Parity
                          </Badge>
                        </div>
                      </CardHeader>
                      <CardContent className="space-y-4">
                        <div>
                          <p className="text-sm text-muted-foreground mb-2">Alternative Options:</p>
                          <div className="flex flex-wrap gap-2">
                            {mapping.alternativeOptions.map((alt, altIndex) => (
                              <Badge key={altIndex} variant="outline" className="border-violet-500/30">
                                {alt}
                              </Badge>
                            ))}
                          </div>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                          <div className="space-y-2">
                            <div className="flex items-center gap-2 text-sm font-medium text-red-600 dark:text-red-400">
                              <AlertTriangle className="h-4 w-4" />
                              Feature Gaps
                            </div>
                            <ul className="text-sm text-muted-foreground space-y-1">
                              {mapping.gaps.map((gap, gapIndex) => (
                                <li key={gapIndex} className="flex items-start gap-2">
                                  <span className="text-red-500 mt-1">•</span>
                                  {gap}
                                </li>
                              ))}
                            </ul>
                          </div>
                          <div className="space-y-2">
                            <div className="flex items-center gap-2 text-sm font-medium text-green-600 dark:text-green-400">
                              <CheckCircle2 className="h-4 w-4" />
                              Workarounds
                            </div>
                            <ul className="text-sm text-muted-foreground space-y-1">
                              {mapping.workarounds.map((workaround, wIndex) => (
                                <li key={wIndex} className="flex items-start gap-2">
                                  <span className="text-green-500 mt-1">•</span>
                                  {workaround}
                                </li>
                              ))}
                            </ul>
                          </div>
                        </div>

                        <div className="flex items-start gap-2 pt-2 border-t border-violet-500/10">
                          <Info className="h-4 w-4 text-violet-500 mt-0.5 shrink-0" />
                          <p className="text-sm text-muted-foreground">{mapping.notes}</p>
                        </div>
                      </CardContent>
                    </Card>
                  ))}
                </div>
              </ScrollArea>
            </CardContent>
          </Card>

          <Card className="border-violet-500/20">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <ExternalLink className="h-5 w-5 text-violet-500" />
                Third-Party Visual Recommendations
              </CardTitle>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Visual</TableHead>
                    <TableHead>Best For</TableHead>
                    <TableHead>Availability</TableHead>
                    <TableHead>License</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  <TableRow data-testid="row-arcgis">
                    <TableCell className="font-medium">ArcGIS Maps for Power BI</TableCell>
                    <TableCell>Points, Areas, Density, Reference Layers</TableCell>
                    <TableCell><Badge variant="outline">AppSource</Badge></TableCell>
                    <TableCell>Free / Premium tiers</TableCell>
                  </TableRow>
                  <TableRow data-testid="row-azure-maps">
                    <TableCell className="font-medium">Azure Maps Visual</TableCell>
                    <TableCell>Microsoft integration, Custom styling</TableCell>
                    <TableCell><Badge variant="outline">AppSource</Badge></TableCell>
                    <TableCell>Azure subscription required</TableCell>
                  </TableRow>
                  <TableRow data-testid="row-mapbox">
                    <TableCell className="font-medium">Mapbox Visual</TableCell>
                    <TableCell>Custom basemaps, Complex styling</TableCell>
                    <TableCell><Badge variant="outline">Custom</Badge></TableCell>
                    <TableCell>Mapbox account required</TableCell>
                  </TableRow>
                  <TableRow data-testid="row-icon-map">
                    <TableCell className="font-medium">Icon Map</TableCell>
                    <TableCell>Custom icons, SVG markers</TableCell>
                    <TableCell><Badge variant="outline">AppSource</Badge></TableCell>
                    <TableCell>Free</TableCell>
                  </TableRow>
                  <TableRow data-testid="row-flow-map">
                    <TableCell className="font-medium">Flow Map</TableCell>
                    <TableCell>Origin-destination, Routes</TableCell>
                    <TableCell><Badge variant="outline">AppSource</Badge></TableCell>
                    <TableCell>Free / Premium</TableCell>
                  </TableRow>
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="dataformat" className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card className="border-violet-500/20">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <FileCode className="h-5 w-5 text-violet-500" />
                  Input: Qlik Geo Data Format
                </CardTitle>
                <CardDescription>
                  Enter spatial data in WKT, GeoJSON, or Lat/Long format
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant={selectedFormat === "wkt" ? "default" : "outline"}
                    size="sm"
                    onClick={() => setSelectedFormat("wkt")}
                    className={selectedFormat === "wkt" ? "bg-violet-500 hover:bg-violet-600" : ""}
                    data-testid="button-format-wkt"
                  >
                    WKT (Well-Known Text)
                  </Button>
                  <Button
                    variant={selectedFormat === "geojson" ? "default" : "outline"}
                    size="sm"
                    onClick={() => setSelectedFormat("geojson")}
                    className={selectedFormat === "geojson" ? "bg-violet-500 hover:bg-violet-600" : ""}
                    data-testid="button-format-geojson"
                  >
                    GeoJSON
                  </Button>
                  <Button
                    variant={selectedFormat === "latlong" ? "default" : "outline"}
                    size="sm"
                    onClick={() => setSelectedFormat("latlong")}
                    className={selectedFormat === "latlong" ? "bg-violet-500 hover:bg-violet-600" : ""}
                    data-testid="button-format-latlong"
                  >
                    Lat/Long Pairs
                  </Button>
                </div>

                <Textarea
                  placeholder={dataFormatExamples[selectedFormat].qlik}
                  value={inputData}
                  onChange={(e) => setInputData(e.target.value)}
                  className="h-48 font-mono text-sm"
                  data-testid="textarea-input"
                />

                <div className="flex flex-wrap gap-2">
                  <Button 
                    onClick={handleFormatConversion} 
                    className="bg-violet-500 hover:bg-violet-600"
                    data-testid="button-convert"
                  >
                    Convert to Power BI Format
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() => setInputData(dataFormatExamples[selectedFormat].qlik)}
                    data-testid="button-load-example"
                  >
                    Load Example
                  </Button>
                </div>
              </CardContent>
            </Card>

            <Card className="border-violet-500/20">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <ArrowRight className="h-5 w-5 text-violet-500" />
                  Output: Power BI Format
                </CardTitle>
                <CardDescription>
                  Power BI-compatible spatial data format and code
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <ScrollArea className="h-48 border rounded-md p-3">
                  <pre className="text-sm font-mono whitespace-pre-wrap" data-testid="output-result">
                    {convertedOutput || dataFormatExamples[selectedFormat].powerBI}
                  </pre>
                </ScrollArea>

                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => copyToClipboard(convertedOutput || dataFormatExamples[selectedFormat].powerBI, "Power BI code")}
                    data-testid="button-copy-output"
                  >
                    <Copy className="h-4 w-4 mr-2" />
                    Copy
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => downloadCode(convertedOutput || dataFormatExamples[selectedFormat].powerBI, "powerbi_spatial.txt")}
                    data-testid="button-download-output"
                  >
                    <Download className="h-4 w-4 mr-2" />
                    Download
                  </Button>
                </div>
              </CardContent>
            </Card>
          </div>

          <Card className="border-violet-500/20">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Info className="h-5 w-5 text-violet-500" />
                Coordinate System Validation
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="p-4 bg-violet-500/5 rounded-lg">
                  <h4 className="font-medium mb-2">WGS 84 (EPSG:4326)</h4>
                  <p className="text-sm text-muted-foreground mb-2">Power BI default. Used by GPS and most web maps.</p>
                  <Badge className="bg-green-500/10 text-green-600">Supported</Badge>
                </div>
                <div className="p-4 bg-violet-500/5 rounded-lg">
                  <h4 className="font-medium mb-2">Web Mercator (EPSG:3857)</h4>
                  <p className="text-sm text-muted-foreground mb-2">Used by Google Maps, Bing. Convert to WGS84.</p>
                  <Badge className="bg-yellow-500/10 text-yellow-600">Convert Required</Badge>
                </div>
                <div className="p-4 bg-violet-500/5 rounded-lg">
                  <h4 className="font-medium mb-2">Custom Projections</h4>
                  <p className="text-sm text-muted-foreground mb-2">Local coordinate systems need reprojection.</p>
                  <Badge className="bg-red-500/10 text-red-600">Pre-process Needed</Badge>
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="customshapes" className="space-y-6">
          <Card className="border-violet-500/20">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Shapes className="h-5 w-5 text-violet-500" />
                Custom Shape File Migration Guide
              </CardTitle>
              <CardDescription>
                Convert Qlik GeoAnalytics custom boundaries to Power BI Shape Maps
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ScrollArea className="h-[500px]">
                <div className="space-y-6">
                  {customShapesGuide.map((guide, index) => (
                    <Card key={index} className="bg-violet-500/5 border-violet-500/10" data-testid={`card-shape-guide-${index}`}>
                      <CardHeader className="pb-3">
                        <CardTitle className="text-lg">{guide.format}</CardTitle>
                        <CardDescription>Common source: {guide.sourceUse}</CardDescription>
                      </CardHeader>
                      <CardContent className="space-y-4">
                        <div>
                          <p className="text-sm font-medium mb-2">Conversion Steps:</p>
                          <ol className="list-decimal list-inside space-y-1 text-sm text-muted-foreground">
                            {guide.conversionSteps.map((step, stepIndex) => (
                              <li key={stepIndex}>{step}</li>
                            ))}
                          </ol>
                        </div>
                        <div>
                          <p className="text-sm font-medium mb-2">Recommended Tools:</p>
                          <div className="flex flex-wrap gap-2">
                            {guide.toolsRecommended.map((tool, toolIndex) => (
                              <Badge key={toolIndex} variant="outline" className="border-violet-500/30">
                                {tool}
                              </Badge>
                            ))}
                          </div>
                        </div>
                      </CardContent>
                    </Card>
                  ))}
                </div>
              </ScrollArea>
            </CardContent>
          </Card>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card className="border-violet-500/20">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <FileCode className="h-5 w-5 text-violet-500" />
                  TopoJSON for Shape Map
                </CardTitle>
              </CardHeader>
              <CardContent>
                <ScrollArea className="h-64">
                  <pre className="text-sm font-mono bg-violet-500/5 p-4 rounded-lg" data-testid="code-topojson-example">
{`// Example TopoJSON structure for Power BI Shape Map
{
  "type": "Topology",
  "objects": {
    "regions": {
      "type": "GeometryCollection",
      "geometries": [
        {
          "type": "Polygon",
          "id": "REGION_001",
          "properties": {
            "name": "North Region"
          },
          "arcs": [[0]]
        }
      ]
    }
  },
  "arcs": [
    [[100, 0], [101, 0], [101, 1], [100, 1], [100, 0]]
  ]
}

// Your data must have a column matching the "id" field
// Example: Region_ID = "REGION_001"`}
                  </pre>
                </ScrollArea>
                <div className="flex gap-2 mt-4">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => copyToClipboard('{"type":"Topology","objects":{"regions":{"type":"GeometryCollection","geometries":[{"type":"Polygon","id":"REGION_001","properties":{"name":"North Region"},"arcs":[[0]]}]}},"arcs":[[[100,0],[101,0],[101,1],[100,1],[100,0]]]}', "TopoJSON template")}
                    data-testid="button-copy-topojson"
                  >
                    <Copy className="h-4 w-4 mr-2" />
                    Copy Template
                  </Button>
                </div>
              </CardContent>
            </Card>

            <Card className="border-violet-500/20">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Globe className="h-5 w-5 text-violet-500" />
                  Azure Maps Integration
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <p className="text-sm text-muted-foreground">
                  For complex custom shapes, Azure Maps provides a robust alternative to Shape Map with additional features.
                </p>
                <div className="space-y-3">
                  <div className="flex items-start gap-2">
                    <CheckCircle2 className="h-4 w-4 text-green-500 mt-1 shrink-0" />
                    <span className="text-sm">Supports GeoJSON directly without conversion</span>
                  </div>
                  <div className="flex items-start gap-2">
                    <CheckCircle2 className="h-4 w-4 text-green-500 mt-1 shrink-0" />
                    <span className="text-sm">Custom tile layers for detailed basemaps</span>
                  </div>
                  <div className="flex items-start gap-2">
                    <CheckCircle2 className="h-4 w-4 text-green-500 mt-1 shrink-0" />
                    <span className="text-sm">Real-time data overlays via REST API</span>
                  </div>
                  <div className="flex items-start gap-2">
                    <CheckCircle2 className="h-4 w-4 text-green-500 mt-1 shrink-0" />
                    <span className="text-sm">Integration with Azure services (IoT, Streaming)</span>
                  </div>
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="h-4 w-4 text-yellow-500 mt-1 shrink-0" />
                    <span className="text-sm">Requires Azure subscription with Maps resource</span>
                  </div>
                </div>
                <pre className="text-sm font-mono bg-violet-500/5 p-3 rounded-lg" data-testid="code-azure-setup">
{`// Azure Maps setup in Power BI
// 1. Create Azure Maps account
// 2. Get subscription key
// 3. Install Azure Maps visual from AppSource
// 4. Configure with subscription key`}
                </pre>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="functions" className="space-y-6">
          <Card className="border-violet-500/20">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Calculator className="h-5 w-5 text-violet-500" />
                Qlik GeoAnalytics Functions to DAX/Power Query
              </CardTitle>
              <CardDescription>
                Mapping spatial functions to Power BI equivalents with implementation complexity
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ScrollArea className="h-[600px]">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="min-w-[180px]">Qlik Function</TableHead>
                      <TableHead>DAX Equivalent</TableHead>
                      <TableHead>Power Query (M)</TableHead>
                      <TableHead>Third-Party</TableHead>
                      <TableHead>Complexity</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {spatialFunctions.map((func, index) => (
                      <TableRow key={index} data-testid={`row-function-${index}`}>
                        <TableCell className="font-mono text-sm font-medium text-violet-600 dark:text-violet-400">
                          {func.qlikFunction}
                        </TableCell>
                        <TableCell className="text-sm max-w-[200px]">{func.daxEquivalent}</TableCell>
                        <TableCell className="text-sm max-w-[200px]">{func.powerQueryEquivalent}</TableCell>
                        <TableCell className="text-sm">{func.thirdPartyOption}</TableCell>
                        <TableCell>
                          <Badge className={getComplexityBadge(func.complexity)}>
                            {func.complexity}
                          </Badge>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </ScrollArea>
            </CardContent>
          </Card>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card className="border-violet-500/20">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <FileCode className="h-5 w-5 text-violet-500" />
                  GeoDistance DAX Implementation
                </CardTitle>
              </CardHeader>
              <CardContent>
                <ScrollArea className="h-64">
                  <pre className="text-sm font-mono bg-violet-500/5 p-4 rounded-lg" data-testid="code-geodistance-dax">
{`// Haversine Distance Formula in DAX
Distance (km) = 
VAR Lat1 = RADIANS([Latitude1])
VAR Lat2 = RADIANS([Latitude2])
VAR Lon1 = RADIANS([Longitude1])
VAR Lon2 = RADIANS([Longitude2])
VAR DeltaLat = Lat2 - Lat1
VAR DeltaLon = Lon2 - Lon1
VAR A = 
    POWER(SIN(DeltaLat / 2), 2) + 
    COS(Lat1) * COS(Lat2) * 
    POWER(SIN(DeltaLon / 2), 2)
VAR C = 2 * ASIN(SQRT(A))
VAR R = 6371  // Earth radius in km
RETURN
    R * C

// Example usage:
// Distance between two cities
City Distance = 
CALCULATE(
    [Distance (km)],
    FILTER(
        Cities,
        [City] = "New York"
    )
)`}
                  </pre>
                </ScrollArea>
                <div className="flex gap-2 mt-4">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => copyToClipboard('Distance (km) = \nVAR Lat1 = RADIANS([Latitude1])\nVAR Lat2 = RADIANS([Latitude2])\nVAR Lon1 = RADIANS([Longitude1])\nVAR Lon2 = RADIANS([Longitude2])\nVAR DeltaLat = Lat2 - Lat1\nVAR DeltaLon = Lon2 - Lon1\nVAR A = POWER(SIN(DeltaLat / 2), 2) + COS(Lat1) * COS(Lat2) * POWER(SIN(DeltaLon / 2), 2)\nVAR C = 2 * ASIN(SQRT(A))\nVAR R = 6371\nRETURN R * C', "GeoDistance DAX")}
                    data-testid="button-copy-geodistance"
                  >
                    <Copy className="h-4 w-4 mr-2" />
                    Copy DAX
                  </Button>
                </div>
              </CardContent>
            </Card>

            <Card className="border-violet-500/20">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <FileCode className="h-5 w-5 text-violet-500" />
                  Power Query Spatial Functions
                </CardTitle>
              </CardHeader>
              <CardContent>
                <ScrollArea className="h-64">
                  <pre className="text-sm font-mono bg-violet-500/5 p-4 rounded-lg" data-testid="code-powerquery-spatial">
{`// Power Query (M) - Calculate Distance
let
    // Haversine function
    GeoDistance = (lat1, lon1, lat2, lon2) =>
        let
            R = 6371,
            dLat = (lat2 - lat1) * Number.PI / 180,
            dLon = (lon2 - lon1) * Number.PI / 180,
            a = Number.Power(Number.Sin(dLat/2), 2) + 
                Number.Cos(lat1 * Number.PI / 180) * 
                Number.Cos(lat2 * Number.PI / 180) * 
                Number.Power(Number.Sin(dLon/2), 2),
            c = 2 * Number.Asin(Number.Sqrt(a))
        in
            R * c,
    
    // Add distance column
    AddDistance = Table.AddColumn(
        Source, 
        "Distance_km", 
        each GeoDistance(
            [FromLat], [FromLon], 
            [ToLat], [ToLon]
        )
    )
in
    AddDistance

// Bounding Box calculation
BoundingBox = (data) =>
    let
        MinLat = List.Min(data[Latitude]),
        MaxLat = List.Max(data[Latitude]),
        MinLon = List.Min(data[Longitude]),
        MaxLon = List.Max(data[Longitude])
    in
        [MinLat=MinLat, MaxLat=MaxLat, 
         MinLon=MinLon, MaxLon=MaxLon]`}
                  </pre>
                </ScrollArea>
                <div className="flex gap-2 mt-4">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => copyToClipboard('GeoDistance = (lat1, lon1, lat2, lon2) => let R = 6371, dLat = (lat2 - lat1) * Number.PI / 180, dLon = (lon2 - lon1) * Number.PI / 180, a = Number.Power(Number.Sin(dLat/2), 2) + Number.Cos(lat1 * Number.PI / 180) * Number.Cos(lat2 * Number.PI / 180) * Number.Power(Number.Sin(dLon/2), 2), c = 2 * Number.Asin(Number.Sqrt(a)) in R * c', "Power Query GeoDistance")}
                    data-testid="button-copy-powerquery"
                  >
                    <Copy className="h-4 w-4 mr-2" />
                    Copy M Code
                  </Button>
                </div>
              </CardContent>
            </Card>
          </div>

          <Card className="border-violet-500/20">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <ExternalLink className="h-5 w-5 text-violet-500" />
                Third-Party Spatial Visual Capabilities
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="p-4 bg-violet-500/5 rounded-lg" data-testid="card-esri-capabilities">
                  <h4 className="font-medium mb-2 flex items-center gap-2">
                    <Globe className="h-4 w-4 text-violet-500" />
                    Esri ArcGIS
                  </h4>
                  <ul className="text-sm text-muted-foreground space-y-1">
                    <li>• Spatial analytics built-in</li>
                    <li>• Drive-time analysis</li>
                    <li>• Demographic enrichment</li>
                    <li>• Geocoding services</li>
                    <li>• Reference layers</li>
                  </ul>
                </div>
                <div className="p-4 bg-violet-500/5 rounded-lg" data-testid="card-mapbox-capabilities">
                  <h4 className="font-medium mb-2 flex items-center gap-2">
                    <Map className="h-4 w-4 text-violet-500" />
                    Mapbox
                  </h4>
                  <ul className="text-sm text-muted-foreground space-y-1">
                    <li>• Custom map styles</li>
                    <li>• 3D terrain and buildings</li>
                    <li>• Real-time data layers</li>
                    <li>• Turf.js integration</li>
                    <li>• Offline capabilities</li>
                  </ul>
                </div>
                <div className="p-4 bg-violet-500/5 rounded-lg" data-testid="card-azure-capabilities">
                  <h4 className="font-medium mb-2 flex items-center gap-2">
                    <Globe className="h-4 w-4 text-violet-500" />
                    Azure Maps
                  </h4>
                  <ul className="text-sm text-muted-foreground space-y-1">
                    <li>• Microsoft ecosystem</li>
                    <li>• Routing and traffic</li>
                    <li>• Weather data</li>
                    <li>• Indoor maps</li>
                    <li>• Geofencing APIs</li>
                  </ul>
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}

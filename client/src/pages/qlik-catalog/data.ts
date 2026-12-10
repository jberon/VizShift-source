import type {
  FeatureComparison,
  EntityMapping,
  ExportStep,
  IntegrationPattern,
  GovernancePolicy,
  StewardshipRole,
  CertificationWorkflow,
  ComplianceItem,
} from "./types";

export const featureComparisons: FeatureComparison[] = [
  {
    category: "Data Discovery",
    feature: "Automated Scanning",
    qlikCatalog: "Source system scanning with connectors",
    purview: "Multi-cloud scanning with 100+ connectors",
    powerBI: "Dataset and dataflow scanning",
    qlikParity: 100,
    purviewParity: 95,
    powerBIParity: 70,
    migrationComplexity: "medium",
    notes: "Purview offers broader source support"
  },
  {
    category: "Data Discovery",
    feature: "Search & Browse",
    qlikCatalog: "Full-text search across metadata",
    purview: "AI-powered search with faceted navigation",
    powerBI: "Workspace and dataset search",
    qlikParity: 100,
    purviewParity: 100,
    powerBIParity: 80,
    migrationComplexity: "low",
    notes: "Purview adds AI recommendations"
  },
  {
    category: "Data Discovery",
    feature: "Data Profiling",
    qlikCatalog: "Statistical profiling of datasets",
    purview: "Automated profiling with quality metrics",
    powerBI: "Schema detection and preview",
    qlikParity: 100,
    purviewParity: 90,
    powerBIParity: 60,
    migrationComplexity: "medium",
    notes: "Similar capabilities, different UX"
  },
  {
    category: "Lineage",
    feature: "End-to-End Lineage",
    qlikCatalog: "Column-level lineage tracking",
    purview: "Column-level lineage with visual explorer",
    powerBI: "Dataset to report lineage",
    qlikParity: 100,
    purviewParity: 95,
    powerBIParity: 75,
    migrationComplexity: "high",
    notes: "Lineage migration requires careful mapping"
  },
  {
    category: "Lineage",
    feature: "Impact Analysis",
    qlikCatalog: "Downstream impact visualization",
    purview: "Bi-directional impact analysis",
    powerBI: "Dataset impact analysis",
    qlikParity: 100,
    purviewParity: 100,
    powerBIParity: 80,
    migrationComplexity: "medium",
    notes: "Purview offers richer analysis"
  },
  {
    category: "Lineage",
    feature: "ETL Integration",
    qlikCatalog: "Qlik pipeline lineage capture",
    purview: "Azure Data Factory, Synapse integration",
    powerBI: "Dataflow lineage tracking",
    qlikParity: 100,
    purviewParity: 85,
    powerBIParity: 70,
    migrationComplexity: "high",
    notes: "Platform-specific integrations differ"
  },
  {
    category: "Governance",
    feature: "Data Stewardship",
    qlikCatalog: "Role-based stewardship workflows",
    purview: "Integrated stewardship with approvals",
    powerBI: "Workspace-based ownership",
    qlikParity: 100,
    purviewParity: 90,
    powerBIParity: 65,
    migrationComplexity: "medium",
    notes: "Workflow migration may need adjustment"
  },
  {
    category: "Governance",
    feature: "Access Policies",
    qlikCatalog: "Catalog access control",
    purview: "Azure RBAC integration with policies",
    powerBI: "Row-level security, workspace roles",
    qlikParity: 100,
    purviewParity: 100,
    powerBIParity: 85,
    migrationComplexity: "medium",
    notes: "Leverage Azure AD for enhanced security"
  },
  {
    category: "Governance",
    feature: "Audit Trail",
    qlikCatalog: "User activity logging",
    purview: "Comprehensive audit with Azure Monitor",
    powerBI: "Activity logs and usage metrics",
    qlikParity: 100,
    purviewParity: 100,
    powerBIParity: 90,
    migrationComplexity: "low",
    notes: "Enhanced logging in Azure ecosystem"
  },
  {
    category: "Classification",
    feature: "Sensitivity Labels",
    qlikCatalog: "Custom classification tags",
    purview: "Microsoft 365 sensitivity labels",
    powerBI: "Sensitivity label inheritance",
    qlikParity: 100,
    purviewParity: 100,
    powerBIParity: 90,
    migrationComplexity: "medium",
    notes: "Unified labeling across Microsoft 365"
  },
  {
    category: "Classification",
    feature: "Auto-Classification",
    qlikCatalog: "Rule-based classification",
    purview: "AI-powered auto-classification",
    powerBI: "Inherited from data sources",
    qlikParity: 100,
    purviewParity: 100,
    powerBIParity: 60,
    migrationComplexity: "medium",
    notes: "Purview uses ML for classification"
  },
  {
    category: "Classification",
    feature: "PII Detection",
    qlikCatalog: "Pattern-based PII detection",
    purview: "Built-in PII classifiers with ML",
    powerBI: "Via Purview integration",
    qlikParity: 100,
    purviewParity: 100,
    powerBIParity: 70,
    migrationComplexity: "low",
    notes: "Leverage pre-built Purview classifiers"
  },
  {
    category: "Glossary",
    feature: "Business Terms",
    qlikCatalog: "Hierarchical term management",
    purview: "Glossary with term templates",
    powerBI: "Dataset descriptions and documentation",
    qlikParity: 100,
    purviewParity: 95,
    powerBIParity: 50,
    migrationComplexity: "low",
    notes: "Direct term migration possible"
  },
  {
    category: "Glossary",
    feature: "Term Relationships",
    qlikCatalog: "Synonyms and related terms",
    purview: "Rich relationships with inheritance",
    powerBI: "Basic field descriptions",
    qlikParity: 100,
    purviewParity: 100,
    powerBIParity: 40,
    migrationComplexity: "medium",
    notes: "Purview supports more relationship types"
  },
  {
    category: "Glossary",
    feature: "Term-Asset Linking",
    qlikCatalog: "Manual and automated linking",
    purview: "Automated term assignment",
    powerBI: "Manual field documentation",
    qlikParity: 100,
    purviewParity: 95,
    powerBIParity: 45,
    migrationComplexity: "medium",
    notes: "Re-establish links post-migration"
  }
];

export const entityMappings: EntityMapping[] = [
  {
    qlikEntity: "Data Source",
    purviewType: "azure_data_source",
    powerBIType: "Gateway / Connection",
    description: "Connection configuration for external systems",
    automatable: true,
    notes: "Map to appropriate Azure connector type"
  },
  {
    qlikEntity: "Dataset",
    purviewType: "DataSet",
    powerBIType: "Semantic Model",
    description: "Logical grouping of data assets",
    automatable: true,
    notes: "Preserve relationships and lineage"
  },
  {
    qlikEntity: "Table",
    purviewType: "azure_sql_table / azure_blob_path",
    powerBIType: "Table (in model)",
    description: "Physical data container",
    automatable: true,
    notes: "Type depends on target storage"
  },
  {
    qlikEntity: "Column",
    purviewType: "column",
    powerBIType: "Column / Measure",
    description: "Field within a table",
    automatable: true,
    notes: "Include data type and classification"
  },
  {
    qlikEntity: "Business Term",
    purviewType: "AtlasGlossaryTerm",
    powerBIType: "Field Description",
    description: "Business vocabulary entry",
    automatable: true,
    notes: "Migrate with parent hierarchy"
  },
  {
    qlikEntity: "Classification",
    purviewType: "classification",
    powerBIType: "Sensitivity Label",
    description: "Data sensitivity tag",
    automatable: true,
    notes: "Map to Purview classification types"
  },
  {
    qlikEntity: "Lineage Relationship",
    purviewType: "Process / DataFlow",
    powerBIType: "Dataflow / Dataset Reference",
    description: "Data transformation tracking",
    automatable: false,
    notes: "Requires manual validation"
  },
  {
    qlikEntity: "Data Owner",
    purviewType: "Contact (Owner)",
    powerBIType: "Workspace Admin / Owner",
    description: "Stewardship assignment",
    automatable: true,
    notes: "Map to Azure AD identities"
  },
  {
    qlikEntity: "Custom Attribute",
    purviewType: "Custom Type Attribute",
    powerBIType: "Extended Properties",
    description: "Extended metadata properties",
    automatable: false,
    notes: "Define custom types in Purview first"
  }
];

export const exportSteps: ExportStep[] = [
  {
    step: 1,
    title: "Authenticate with Qlik Catalog API",
    description: "Obtain authentication token for API access",
    endpoint: "POST /api/v1/auth/token",
    format: "JSON",
    codeExample: `# Python - Authenticate with Qlik Catalog
import requests

auth_url = "https://your-qlik-catalog.com/api/v1/auth/token"
credentials = {
    "username": "api_user",
    "password": "your_api_key"
}

response = requests.post(auth_url, json=credentials)
token = response.json()["access_token"]

headers = {
    "Authorization": f"Bearer {token}",
    "Content-Type": "application/json"
}`
  },
  {
    step: 2,
    title: "Export Data Sources Inventory",
    description: "Retrieve all registered data sources with connection details",
    endpoint: "GET /api/v1/datasources",
    format: "JSON",
    codeExample: `# Export all data sources
datasources_url = "https://your-qlik-catalog.com/api/v1/datasources"

response = requests.get(datasources_url, headers=headers)
datasources = response.json()["data"]

# Save to JSON
import json
with open("qlik_datasources.json", "w") as f:
    json.dump(datasources, f, indent=2)

print(f"Exported {len(datasources)} data sources")`
  },
  {
    step: 3,
    title: "Export Dataset Metadata",
    description: "Extract all datasets with schema information and relationships",
    endpoint: "GET /api/v1/datasets?include=schema,lineage",
    format: "JSON",
    codeExample: `# Export datasets with full metadata
datasets_url = "https://your-qlik-catalog.com/api/v1/datasets"
params = {
    "include": "schema,lineage,classifications",
    "limit": 1000
}

all_datasets = []
offset = 0

while True:
    params["offset"] = offset
    response = requests.get(datasets_url, headers=headers, params=params)
    data = response.json()
    
    all_datasets.extend(data["data"])
    
    if len(data["data"]) < 1000:
        break
    offset += 1000

with open("qlik_datasets.json", "w") as f:
    json.dump(all_datasets, f, indent=2)

print(f"Exported {len(all_datasets)} datasets")`
  },
  {
    step: 4,
    title: "Export Business Glossary",
    description: "Export all glossary terms with relationships and assignments",
    endpoint: "GET /api/v1/glossary/terms",
    format: "JSON",
    codeExample: `# Export business glossary
glossary_url = "https://your-qlik-catalog.com/api/v1/glossary/terms"
params = {
    "include": "relationships,assignments,hierarchy"
}

response = requests.get(glossary_url, headers=headers, params=params)
glossary = response.json()["data"]

with open("qlik_glossary.json", "w") as f:
    json.dump(glossary, f, indent=2)

print(f"Exported {len(glossary)} glossary terms")`
  },
  {
    step: 5,
    title: "Export Lineage Information",
    description: "Extract complete lineage graphs for all assets",
    endpoint: "GET /api/v1/lineage/export",
    format: "JSON",
    codeExample: `# Export lineage information
lineage_url = "https://your-qlik-catalog.com/api/v1/lineage/export"
params = {
    "depth": 10,  # Maximum traversal depth
    "direction": "both",  # Upstream and downstream
    "format": "json"
}

response = requests.get(lineage_url, headers=headers, params=params)
lineage = response.json()

with open("qlik_lineage.json", "w") as f:
    json.dump(lineage, f, indent=2)

print(f"Exported lineage with {len(lineage['nodes'])} nodes and {len(lineage['edges'])} edges")`
  },
  {
    step: 6,
    title: "Export Classifications and Tags",
    description: "Retrieve all classification definitions and asset assignments",
    endpoint: "GET /api/v1/classifications",
    format: "JSON",
    codeExample: `# Export classifications
classifications_url = "https://your-qlik-catalog.com/api/v1/classifications"

response = requests.get(classifications_url, headers=headers)
classifications = response.json()["data"]

# Get assignments for each classification
for classification in classifications:
    assignments_url = f"{classifications_url}/{classification['id']}/assignments"
    assignments = requests.get(assignments_url, headers=headers).json()
    classification["assignments"] = assignments["data"]

with open("qlik_classifications.json", "w") as f:
    json.dump(classifications, f, indent=2)

print(f"Exported {len(classifications)} classifications with assignments")`
  }
];

export const purviewMigrationSteps = [
  {
    phase: "Preparation",
    steps: [
      "Create Microsoft Purview account in Azure portal",
      "Configure Purview collections for organizational hierarchy",
      "Set up managed identity for API access",
      "Define custom type definitions for Qlik-specific metadata",
      "Create classification rules matching Qlik patterns"
    ]
  },
  {
    phase: "Glossary Migration",
    steps: [
      "Export Qlik glossary to Purview-compatible format",
      "Create glossary term templates in Purview",
      "Import terms preserving parent-child hierarchy",
      "Validate term relationships and synonyms",
      "Re-establish term-to-asset assignments"
    ]
  },
  {
    phase: "Asset Migration",
    steps: [
      "Transform Qlik entities to Purview types",
      "Use Atlas API to bulk import assets",
      "Apply classifications to migrated assets",
      "Link assets to glossary terms",
      "Validate asset counts and metadata completeness"
    ]
  },
  {
    phase: "Lineage Migration",
    steps: [
      "Map Qlik lineage to Purview process entities",
      "Create transformation activities in Purview",
      "Establish column-level lineage connections",
      "Validate lineage paths end-to-end",
      "Document any lineage gaps"
    ]
  },
  {
    phase: "Validation",
    steps: [
      "Compare asset counts between systems",
      "Verify classification accuracy",
      "Test lineage visualization in Purview",
      "Validate search and discovery functionality",
      "Document migration exceptions"
    ]
  }
];

export const classificationMappings = [
  { qlik: "Public", purview: "Public", powerBI: "Non-Business", sensitivityLevel: "Non-Business" },
  { qlik: "Internal", purview: "General", powerBI: "General", sensitivityLevel: "General" },
  { qlik: "Confidential", purview: "Confidential", powerBI: "Confidential", sensitivityLevel: "Confidential" },
  { qlik: "Restricted", purview: "Highly Confidential", powerBI: "Highly Confidential", sensitivityLevel: "Highly Confidential" },
  { qlik: "PII", purview: "Personal Data", powerBI: "Personal Data", sensitivityLevel: "Confidential" },
  { qlik: "PHI", purview: "Protected Health Information", powerBI: "PHI", sensitivityLevel: "Highly Confidential" },
  { qlik: "PCI", purview: "Payment Card Industry", powerBI: "PCI-DSS", sensitivityLevel: "Highly Confidential" },
  { qlik: "Financial", purview: "Financial Data", powerBI: "Financial", sensitivityLevel: "Confidential" }
];

export const integrationPatterns: IntegrationPattern[] = [
  {
    name: "Scheduled Sync Pattern",
    description: "Periodic synchronization of metadata changes between systems",
    useCase: "Maintain consistency during migration transition period",
    complexity: "medium",
    codeExample: `# Scheduled sync between Qlik Catalog and Purview
import schedule
import time
from datetime import datetime, timedelta

def sync_metadata():
    # Get changes from Qlik Catalog since last sync
    last_sync = get_last_sync_time()
    
    qlik_changes = requests.get(
        f"{QLIK_API}/changes",
        headers=qlik_headers,
        params={"since": last_sync.isoformat()}
    ).json()
    
    # Transform and push to Purview
    for change in qlik_changes["data"]:
        purview_entity = transform_to_purview(change)
        
        response = requests.post(
            f"{PURVIEW_API}/catalog/api/atlas/v2/entity",
            headers=purview_headers,
            json={"entity": purview_entity}
        )
        
        if response.status_code == 200:
            log_sync_success(change["id"])
        else:
            log_sync_failure(change["id"], response.text)
    
    save_sync_time(datetime.utcnow())

# Run every 15 minutes
schedule.every(15).minutes.do(sync_metadata)

while True:
    schedule.run_pending()
    time.sleep(60)`
  },
  {
    name: "Event-Driven Sync Pattern",
    description: "Real-time synchronization using webhooks and event streams",
    useCase: "Immediate metadata consistency for critical assets",
    complexity: "high",
    codeExample: `# Event-driven sync using webhooks
from flask import Flask, request
import requests

app = Flask(__name__)

@app.route("/webhook/qlik-catalog", methods=["POST"])
def handle_qlik_event():
    event = request.json
    event_type = event.get("type")
    
    if event_type == "asset.created":
        handle_asset_created(event["data"])
    elif event_type == "asset.updated":
        handle_asset_updated(event["data"])
    elif event_type == "classification.assigned":
        handle_classification_change(event["data"])
    elif event_type == "lineage.updated":
        handle_lineage_update(event["data"])
    
    return {"status": "processed"}, 200

def handle_asset_created(data):
    purview_entity = transform_to_purview(data)
    
    response = requests.post(
        f"{PURVIEW_API}/catalog/api/atlas/v2/entity",
        headers=get_purview_headers(),
        json={"entity": purview_entity}
    )
    
    return response.status_code == 200

if __name__ == "__main__":
    app.run(host="0.0.0.0", port=5001)`
  },
  {
    name: "Bulk Import Pattern",
    description: "High-volume initial migration using batch processing",
    useCase: "Initial migration of large metadata catalogs",
    complexity: "medium",
    codeExample: `# Bulk import to Purview using Atlas API
import requests
from concurrent.futures import ThreadPoolExecutor
import json

def chunk_list(lst, chunk_size):
    for i in range(0, len(lst), chunk_size):
        yield lst[i:i + chunk_size]

def import_entities_batch(entities):
    payload = {
        "entities": entities
    }
    
    response = requests.post(
        f"{PURVIEW_API}/catalog/api/atlas/v2/entity/bulk",
        headers=get_purview_headers(),
        json=payload
    )
    
    return response.json()

def bulk_migrate_assets():
    # Load exported Qlik assets
    with open("qlik_datasets.json", "r") as f:
        qlik_assets = json.load(f)
    
    # Transform to Purview entities
    purview_entities = [
        transform_to_purview(asset) 
        for asset in qlik_assets
    ]
    
    # Process in batches of 50
    results = []
    for batch in chunk_list(purview_entities, 50):
        result = import_entities_batch(batch)
        results.append(result)
        print(f"Imported batch: {len(result.get('guidAssignments', {}))}")
    
    # Generate migration report
    total_imported = sum(
        len(r.get("guidAssignments", {})) 
        for r in results
    )
    print(f"Total entities imported: {total_imported}")

bulk_migrate_assets()`
  },
  {
    name: "Bidirectional Sync Pattern",
    description: "Two-way synchronization for hybrid governance scenarios",
    useCase: "Organizations maintaining both catalogs during transition",
    complexity: "high",
    codeExample: `# Bidirectional sync with conflict resolution
from enum import Enum
from datetime import datetime

class ConflictResolution(Enum):
    QLIK_WINS = "qlik_wins"
    PURVIEW_WINS = "purview_wins"
    LATEST_WINS = "latest_wins"
    MERGE = "merge"

class BidirectionalSync:
    def __init__(self, resolution_strategy=ConflictResolution.LATEST_WINS):
        self.resolution = resolution_strategy
        self.sync_log = []
    
    def sync_asset(self, asset_id):
        qlik_asset = self.get_qlik_asset(asset_id)
        purview_asset = self.get_purview_asset(asset_id)
        
        if not purview_asset:
            # New in Qlik, create in Purview
            return self.create_in_purview(qlik_asset)
        
        if not qlik_asset:
            # Deleted in Qlik, handle in Purview
            return self.handle_deletion(purview_asset)
        
        # Check for conflicts
        if self.has_conflict(qlik_asset, purview_asset):
            return self.resolve_conflict(qlik_asset, purview_asset)
        
        # No conflict, sync changes
        return self.merge_changes(qlik_asset, purview_asset)
    
    def resolve_conflict(self, qlik_asset, purview_asset):
        if self.resolution == ConflictResolution.LATEST_WINS:
            if qlik_asset["modified"] > purview_asset["modified"]:
                return self.update_purview(qlik_asset)
            else:
                return self.update_qlik(purview_asset)
        
        elif self.resolution == ConflictResolution.MERGE:
            merged = self.merge_metadata(qlik_asset, purview_asset)
            self.update_both(merged)
            return merged

# Usage
sync = BidirectionalSync(ConflictResolution.LATEST_WINS)
sync.sync_asset("asset-12345")`
  }
];

export const governancePolicies: GovernancePolicy[] = [
  {
    qlikPolicy: "Data Access Request Workflow",
    purviewEquivalent: "Access Request Policies",
    powerBIEquivalent: "Request Access Flow",
    migrationPath: "Configure Azure AD access packages with approval workflows",
    complexity: "medium"
  },
  {
    qlikPolicy: "Data Quality Rules",
    purviewEquivalent: "Data Quality Policies",
    powerBIEquivalent: "Data Validation Rules (Dataflows)",
    migrationPath: "Migrate quality rules to Purview Data Quality or Azure Data Factory",
    complexity: "high"
  },
  {
    qlikPolicy: "Retention Policies",
    purviewEquivalent: "Retention Policies",
    powerBIEquivalent: "Dataset Refresh Policies",
    migrationPath: "Define retention labels in Microsoft 365 Compliance Center",
    complexity: "medium"
  },
  {
    qlikPolicy: "Classification Policies",
    purviewEquivalent: "Auto-labeling Policies",
    powerBIEquivalent: "Sensitivity Label Policies",
    migrationPath: "Create auto-labeling rules in Purview using pattern matching",
    complexity: "low"
  },
  {
    qlikPolicy: "Data Lineage Policies",
    purviewEquivalent: "Lineage Collection Policies",
    powerBIEquivalent: "Lineage View Settings",
    migrationPath: "Enable lineage extraction for registered data sources",
    complexity: "low"
  },
  {
    qlikPolicy: "Usage Monitoring",
    purviewEquivalent: "Insights & Analytics",
    powerBIEquivalent: "Usage Metrics",
    migrationPath: "Configure Azure Monitor and Log Analytics integration",
    complexity: "medium"
  },
  {
    qlikPolicy: "Data Masking Rules",
    purviewEquivalent: "Dynamic Data Masking (via SQL)",
    powerBIEquivalent: "Row-Level Security",
    migrationPath: "Implement masking at data source level or use RLS in Power BI",
    complexity: "high"
  },
  {
    qlikPolicy: "Approval Workflows",
    purviewEquivalent: "Collection Policies & Approvals",
    powerBIEquivalent: "Endorsement Workflows",
    migrationPath: "Configure Power Automate flows for approval processes",
    complexity: "medium"
  }
];

export const stewardshipRoles: StewardshipRole[] = [
  {
    qlikRole: "Data Owner",
    purviewRole: "Data Owner (Contact)",
    powerBIRole: "Workspace Admin",
    responsibilities: [
      "Approve access requests",
      "Define data quality standards",
      "Manage classifications",
      "Review lineage accuracy"
    ],
    migrationNotes: "Map to Azure AD users, assign Owner contact type in Purview"
  },
  {
    qlikRole: "Data Steward",
    purviewRole: "Data Steward (Contact)",
    powerBIRole: "Member with elevated permissions",
    responsibilities: [
      "Maintain metadata quality",
      "Manage glossary terms",
      "Review classifications",
      "Handle data issues"
    ],
    migrationNotes: "Create custom Steward contact type, assign collection permissions"
  },
  {
    qlikRole: "Data Curator",
    purviewRole: "Collection Admin",
    powerBIRole: "Contributor",
    responsibilities: [
      "Curate asset metadata",
      "Link glossary terms",
      "Validate lineage",
      "Enrich descriptions"
    ],
    migrationNotes: "Grant Collection Admin role for specific collections"
  },
  {
    qlikRole: "Catalog Admin",
    purviewRole: "Purview Data Source Admin",
    powerBIRole: "Capacity Admin",
    responsibilities: [
      "Manage data sources",
      "Configure scanning",
      "Administer catalog",
      "Manage integrations"
    ],
    migrationNotes: "Assign Data Source Administrator role at root collection"
  },
  {
    qlikRole: "Business Analyst",
    purviewRole: "Data Reader",
    powerBIRole: "Viewer",
    responsibilities: [
      "Search and discover data",
      "View lineage",
      "Request access",
      "Use glossary terms"
    ],
    migrationNotes: "Assign Data Reader role for discovery, no edit permissions"
  },
  {
    qlikRole: "Compliance Officer",
    purviewRole: "Compliance Administrator",
    powerBIRole: "Compliance Manager (M365)",
    responsibilities: [
      "Audit data access",
      "Review classifications",
      "Ensure regulatory compliance",
      "Generate compliance reports"
    ],
    migrationNotes: "Assign M365 Compliance Administrator role for cross-platform access"
  }
];

export const certificationWorkflows: CertificationWorkflow[] = [
  {
    name: "Dataset Certification",
    description: "Process to certify datasets as trusted and production-ready",
    qlikProcess: "Custom approval workflow with steward sign-off",
    purviewProcess: "Collection-based certification with endorsement tags",
    powerBIProcess: "Endorsement workflow (Promoted/Certified)",
    steps: [
      "Submit certification request with documentation",
      "Data quality validation by steward",
      "Security review for classifications",
      "Lineage verification for accuracy",
      "Final approval by data owner",
      "Apply certification badge/endorsement"
    ]
  },
  {
    name: "Glossary Term Approval",
    description: "Workflow for approving new business glossary terms",
    qlikProcess: "Term submission with business owner approval",
    purviewProcess: "Glossary term workflow with status tracking",
    powerBIProcess: "Manual documentation (no native workflow)",
    steps: [
      "Submit new term definition",
      "Review by subject matter expert",
      "Validate against existing terms for duplicates",
      "Approve relationships and hierarchy",
      "Publish to glossary",
      "Notify relevant stakeholders"
    ]
  },
  {
    name: "Classification Review",
    description: "Periodic review of data classifications for accuracy",
    qlikProcess: "Scheduled classification audits",
    purviewProcess: "Insights-driven classification review",
    powerBIProcess: "Sensitivity label review via M365 Compliance",
    steps: [
      "Generate classification report",
      "Identify assets for review",
      "Validate current classifications",
      "Update incorrect classifications",
      "Document changes and rationale",
      "Notify impacted data owners"
    ]
  },
  {
    name: "Data Quality Certification",
    description: "Certify datasets meet quality standards",
    qlikProcess: "Quality scorecard with threshold validation",
    purviewProcess: "Data Quality domain scoring",
    powerBIProcess: "Custom Power Automate workflow",
    steps: [
      "Run data quality rules",
      "Calculate quality scores",
      "Compare against thresholds",
      "Generate quality report",
      "Remediate issues if needed",
      "Certify if thresholds met"
    ]
  }
];

export const complianceItems: ComplianceItem[] = [
  {
    regulation: "GDPR",
    qlikFeatures: ["PII detection", "Data lineage", "Access logging", "Right to erasure tracking"],
    purviewFeatures: ["Personal data classification", "Data map lineage", "Audit logs", "Subject rights requests"],
    powerBIFeatures: ["Sensitivity labels", "Activity logs", "Data export controls"],
    gapAnalysis: "Purview provides comprehensive GDPR support with integrated M365 compliance",
    priority: "critical"
  },
  {
    regulation: "Healthcare Privacy",
    qlikFeatures: ["PHI classification", "Access controls", "Audit trails", "Data masking"],
    purviewFeatures: ["PHI auto-classification", "Azure RBAC", "Comprehensive audit", "Integration with Azure security"],
    powerBIFeatures: ["Row-level security", "Sensitivity labels", "Conditional access"],
    gapAnalysis: "Combine Purview classification with Power BI access controls for full coverage",
    priority: "critical"
  },
  {
    regulation: "SOX",
    qlikFeatures: ["Financial data tagging", "Change tracking", "Approval workflows"],
    purviewFeatures: ["Financial classification", "Version history", "Collection policies"],
    powerBIFeatures: ["Endorsement workflows", "Usage metrics", "Change history"],
    gapAnalysis: "Implement Power Automate workflows for approval trails",
    priority: "high"
  },
  {
    regulation: "PCI-DSS",
    qlikFeatures: ["PCI classification", "Encryption flags", "Access logging"],
    purviewFeatures: ["Payment card classification", "Encryption tracking", "Audit integration"],
    powerBIFeatures: ["Sensitivity labels", "Premium encryption", "Network isolation"],
    gapAnalysis: "Ensure end-to-end encryption and network segmentation in Power BI",
    priority: "high"
  },
  {
    regulation: "CCPA",
    qlikFeatures: ["Personal info detection", "Data inventory", "Consent tracking"],
    purviewFeatures: ["California resident data classification", "Asset inventory", "Lineage tracking"],
    powerBIFeatures: ["Data subject request support", "Export capabilities"],
    gapAnalysis: "Use Purview data map for comprehensive personal data inventory",
    priority: "medium"
  },
  {
    regulation: "FERPA",
    qlikFeatures: ["Education records classification", "Access controls", "Directory information"],
    purviewFeatures: ["Custom education classification", "RBAC policies", "Audit logging"],
    powerBIFeatures: ["Row-level security", "Workspace isolation"],
    gapAnalysis: "Create custom classifications for education records in Purview",
    priority: "medium"
  }
];

export const bestPractices = [
  {
    category: "Pre-Migration",
    practices: [
      "Conduct full metadata inventory before migration",
      "Document all custom classifications and their business meaning",
      "Identify critical lineage paths for validation",
      "Create rollback plan for migration failures",
      "Test migration process in non-production environment"
    ]
  },
  {
    category: "During Migration",
    practices: [
      "Migrate in phases by data domain or business unit",
      "Validate each batch before proceeding to next",
      "Maintain sync between systems during transition",
      "Document all migration exceptions and manual fixes",
      "Keep stakeholders informed of progress"
    ]
  },
  {
    category: "Post-Migration",
    practices: [
      "Verify all assets are discoverable in Purview",
      "Test lineage visualization for key data flows",
      "Validate classification accuracy with data owners",
      "Train users on Purview interface and features",
      "Establish ongoing governance processes"
    ]
  },
  {
    category: "Ongoing Governance",
    practices: [
      "Set up automated scanning for new data sources",
      "Configure alerts for classification changes",
      "Establish data stewardship workflows",
      "Schedule regular metadata quality reviews",
      "Integrate with Azure security center for compliance"
    ]
  }
];

export const dataDictionaryTemplate = `# Data Dictionary Template for Migration

## Dataset Information
| Field | Value |
|-------|-------|
| Dataset Name | [Name] |
| Source System | [System] |
| Owner | [Owner Email] |
| Classification | [Public/Internal/Confidential/Restricted] |
| Last Updated | [Date] |

## Column Definitions
| Column Name | Data Type | Description | PII | Business Term |
|------------|-----------|-------------|-----|---------------|
| [column1] | [type] | [description] | [Y/N] | [term] |
| [column2] | [type] | [description] | [Y/N] | [term] |

## Lineage Information
| Source | Transformation | Target |
|--------|---------------|--------|
| [source_table] | [ETL_process] | [target_table] |

## Quality Rules
| Rule Name | Description | Threshold |
|-----------|-------------|-----------|
| [rule1] | [description] | [value] |

## Related Assets
- Upstream: [list of source assets]
- Downstream: [list of dependent assets]
- Related Terms: [glossary terms]
`;

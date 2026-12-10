import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import type { CicdValidateResult, CicdConfigInput } from "@shared/analytics";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { useToast } from "@/hooks/use-toast";
import {
  GitBranch,
  GitMerge,
  Cloud,
  Copy,
  Download,
  Play,
  CheckCircle2,
  Settings,
  Terminal,
  FileCode,
  Rocket,
  Shield,
  Key,
  BookOpen,
  ChevronRight,
  Package,
  Database,
  LayoutDashboard,
  Layers
} from "lucide-react";

type Platform = "azure-devops" | "github-actions" | "gitlab-ci";
type PipelineType = "dataset" | "tabular-model" | "report" | "fabric-workspace";
type Stage = "build" | "test" | "deploy";

interface PipelineConfig {
  platform: Platform;
  pipelineType: PipelineType;
  stages: Stage[];
  workspaceName: string;
  environment: string;
  enablePreDeployScript: boolean;
  enablePostDeployScript: boolean;
  preDeployScript: string;
  postDeployScript: string;
}

const platforms = [
  { id: "azure-devops" as Platform, name: "Azure DevOps", icon: Cloud, color: "text-blue-600" },
  { id: "github-actions" as Platform, name: "GitHub Actions", icon: GitBranch, color: "text-gray-800 dark:text-gray-200" },
  { id: "gitlab-ci" as Platform, name: "GitLab CI", icon: GitMerge, color: "text-orange-600" }
];

const pipelineTypes = [
  { id: "dataset" as PipelineType, name: "Power BI Dataset Deployment", icon: Database, description: "Deploy semantic models to Power BI Service" },
  { id: "tabular-model" as PipelineType, name: "Tabular Model Deployment", icon: Layers, description: "Deploy Analysis Services tabular models" },
  { id: "report" as PipelineType, name: "Power BI Report Deployment", icon: LayoutDashboard, description: "Deploy .pbix reports to workspaces" },
  { id: "fabric-workspace" as PipelineType, name: "Fabric Workspace Deployment", icon: Package, description: "Deploy to Microsoft Fabric workspaces" }
];

const stages: { id: Stage; name: string; description: string }[] = [
  { id: "build", name: "Build", description: "Validate and package artifacts" },
  { id: "test", name: "Test", description: "Run validation tests" },
  { id: "deploy", name: "Deploy", description: "Deploy to target environment" }
];

const platformSetupInstructions: Record<Platform, { title: string; steps: string[] }[]> = {
  "azure-devops": [
    {
      title: "1. Install Power BI Actions Extension",
      steps: [
        "Go to Azure DevOps Marketplace",
        "Search for 'Power BI Actions'",
        "Click 'Get it free' and select your organization",
        "Install the extension to your organization"
      ]
    },
    {
      title: "2. Create Service Connection",
      steps: [
        "Navigate to Project Settings > Service connections",
        "Click 'New service connection'",
        "Select 'Power BI' connection type",
        "Configure with Service Principal credentials",
        "Name it 'PowerBI-ServiceConnection'"
      ]
    },
    {
      title: "3. Configure Pipeline Variables",
      steps: [
        "Go to Pipelines > Library > Variable groups",
        "Create a new variable group 'PowerBI-Variables'",
        "Add required secrets (mark as secret): POWERBI_CLIENT_ID, POWERBI_CLIENT_SECRET, POWERBI_TENANT_ID",
        "Link the variable group to your pipeline"
      ]
    },
    {
      title: "4. Create Pipeline",
      steps: [
        "Go to Pipelines > Create Pipeline",
        "Select your repository",
        "Choose 'Existing Azure Pipelines YAML file'",
        "Select the generated YAML file",
        "Review and run the pipeline"
      ]
    }
  ],
  "github-actions": [
    {
      title: "1. Create GitHub Secrets",
      steps: [
        "Go to Repository Settings > Secrets and variables > Actions",
        "Click 'New repository secret'",
        "Add: POWERBI_CLIENT_ID (Application ID)",
        "Add: POWERBI_CLIENT_SECRET (Client Secret)",
        "Add: POWERBI_TENANT_ID (Directory/Tenant ID)"
      ]
    },
    {
      title: "2. Configure Service Principal",
      steps: [
        "Register an app in Azure AD",
        "Create a client secret",
        "Grant Power BI API permissions",
        "Add service principal to Power BI workspace as Admin"
      ]
    },
    {
      title: "3. Create Workflow File",
      steps: [
        "Create .github/workflows directory in your repository",
        "Save the generated YAML as deploy-powerbi.yml",
        "Commit and push to your repository"
      ]
    },
    {
      title: "4. Trigger Workflow",
      steps: [
        "Push changes to the configured branch",
        "Or manually trigger via Actions tab",
        "Monitor execution in the Actions tab"
      ]
    }
  ],
  "gitlab-ci": [
    {
      title: "1. Configure CI/CD Variables",
      steps: [
        "Go to Settings > CI/CD > Variables",
        "Add: POWERBI_CLIENT_ID (masked)",
        "Add: POWERBI_CLIENT_SECRET (masked, protected)",
        "Add: POWERBI_TENANT_ID (masked)",
        "Optionally set environment scope"
      ]
    },
    {
      title: "2. Set Up Service Principal",
      steps: [
        "Create Azure AD application",
        "Generate client credentials",
        "Configure API permissions for Power BI",
        "Add to Power BI workspace with appropriate role"
      ]
    },
    {
      title: "3. Create Pipeline File",
      steps: [
        "Save the generated YAML as .gitlab-ci.yml",
        "Place in repository root",
        "Commit and push to GitLab"
      ]
    },
    {
      title: "4. Run Pipeline",
      steps: [
        "Pipeline runs automatically on push",
        "View status in CI/CD > Pipelines",
        "Check job logs for deployment status"
      ]
    }
  ]
};

const environmentSecrets: Record<Platform, { name: string; description: string; example: string }[]> = {
  "azure-devops": [
    { name: "POWERBI_CLIENT_ID", description: "Azure AD Application (Client) ID", example: "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" },
    { name: "POWERBI_CLIENT_SECRET", description: "Azure AD Client Secret", example: "your-client-secret-value" },
    { name: "POWERBI_TENANT_ID", description: "Azure AD Directory (Tenant) ID", example: "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" },
    { name: "POWERBI_WORKSPACE_ID", description: "Target Power BI Workspace ID", example: "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" }
  ],
  "github-actions": [
    { name: "POWERBI_CLIENT_ID", description: "Azure AD Application (Client) ID", example: "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" },
    { name: "POWERBI_CLIENT_SECRET", description: "Azure AD Client Secret", example: "your-client-secret-value" },
    { name: "POWERBI_TENANT_ID", description: "Azure AD Directory (Tenant) ID", example: "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" },
    { name: "POWERBI_WORKSPACE_ID", description: "Target Power BI Workspace ID", example: "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" }
  ],
  "gitlab-ci": [
    { name: "POWERBI_CLIENT_ID", description: "Azure AD Application (Client) ID", example: "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" },
    { name: "POWERBI_CLIENT_SECRET", description: "Azure AD Client Secret", example: "your-client-secret-value" },
    { name: "POWERBI_TENANT_ID", description: "Azure AD Directory (Tenant) ID", example: "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" },
    { name: "POWERBI_WORKSPACE_ID", description: "Target Power BI Workspace ID", example: "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" }
  ]
};

function generatePipelineYaml(config: PipelineConfig): string {
  const { platform, pipelineType, stages: selectedStages, workspaceName, environment, enablePreDeployScript, enablePostDeployScript, preDeployScript, postDeployScript } = config;

  if (platform === "azure-devops") {
    return generateAzureDevOpsYaml(config);
  } else if (platform === "github-actions") {
    return generateGitHubActionsYaml(config);
  } else {
    return generateGitLabCIYaml(config);
  }
}

function generateAzureDevOpsYaml(config: PipelineConfig): string {
  const { pipelineType, stages: selectedStages, workspaceName, environment, enablePreDeployScript, enablePostDeployScript, preDeployScript, postDeployScript } = config;

  const pipelineNames: Record<PipelineType, string> = {
    "dataset": "Power BI Dataset Deployment",
    "tabular-model": "Tabular Model Deployment",
    "report": "Power BI Report Deployment",
    "fabric-workspace": "Fabric Workspace Deployment"
  };

  let yaml = `# Azure DevOps Pipeline - ${pipelineNames[pipelineType]}
# Generated by CI/CD Template Generator

trigger:
  branches:
    include:
      - main
      - release/*

pool:
  vmImage: 'windows-latest'

variables:
  - group: PowerBI-Variables
  - name: WorkspaceName
    value: '${workspaceName || "$(POWERBI_WORKSPACE_NAME)"}'
  - name: Environment
    value: '${environment || "production"}'

`;

  if (selectedStages.includes("build")) {
    yaml += `stages:
  - stage: Build
    displayName: 'Build & Validate'
    jobs:
      - job: ValidateArtifacts
        displayName: 'Validate Power BI Artifacts'
        steps:
          - task: PowerShell@2
            displayName: 'Install Power BI Cmdlets'
            inputs:
              targetType: 'inline'
              script: |
                Install-Module -Name MicrosoftPowerBIMgmt -Scope CurrentUser -Force
                Write-Host "Power BI Management module installed"

          - task: PowerShell@2
            displayName: 'Validate ${pipelineType === "dataset" ? "Dataset" : pipelineType === "report" ? "Report" : "Model"} Files'
            inputs:
              targetType: 'inline'
              script: |
                # Validate artifact structure
                ${pipelineType === "dataset" ? `
                $datasets = Get-ChildItem -Path "$(Build.SourcesDirectory)/datasets" -Filter "*.pbix" -Recurse
                if ($datasets.Count -eq 0) {
                    Write-Error "No dataset files found"
                    exit 1
                }
                Write-Host "Found $($datasets.Count) dataset(s) to deploy"` : ""}
                ${pipelineType === "report" ? `
                $reports = Get-ChildItem -Path "$(Build.SourcesDirectory)/reports" -Filter "*.pbix" -Recurse
                if ($reports.Count -eq 0) {
                    Write-Error "No report files found"
                    exit 1
                }
                Write-Host "Found $($reports.Count) report(s) to deploy"` : ""}
                ${pipelineType === "tabular-model" ? `
                $models = Get-ChildItem -Path "$(Build.SourcesDirectory)/models" -Filter "*.bim" -Recurse
                if ($models.Count -eq 0) {
                    Write-Error "No tabular model files found"
                    exit 1
                }
                Write-Host "Found $($models.Count) model(s) to deploy"` : ""}
                ${pipelineType === "fabric-workspace" ? `
                # Validate Fabric workspace configuration
                $configFile = "$(Build.SourcesDirectory)/fabric-config.json"
                if (-not (Test-Path $configFile)) {
                    Write-Error "Fabric configuration file not found"
                    exit 1
                }
                Write-Host "Fabric configuration validated"` : ""}

          - task: PublishBuildArtifacts@1
            displayName: 'Publish Artifacts'
            inputs:
              PathtoPublish: '$(Build.SourcesDirectory)'
              ArtifactName: 'powerbi-artifacts'

`;
  }

  if (selectedStages.includes("test")) {
    yaml += `  - stage: Test
    displayName: 'Test & Validate'
    ${selectedStages.includes("build") ? "dependsOn: Build" : ""}
    jobs:
      - job: RunTests
        displayName: 'Run Validation Tests'
        steps:
          - task: DownloadBuildArtifacts@1
            inputs:
              buildType: 'current'
              downloadType: 'single'
              artifactName: 'powerbi-artifacts'
              downloadPath: '$(System.ArtifactsDirectory)'

          - task: PowerShell@2
            displayName: 'Run DAX Query Tests'
            inputs:
              targetType: 'inline'
              script: |
                # Connect to Power BI Service
                $securePassword = ConvertTo-SecureString "$(POWERBI_CLIENT_SECRET)" -AsPlainText -Force
                $credential = New-Object System.Management.Automation.PSCredential ("$(POWERBI_CLIENT_ID)", $securePassword)
                Connect-PowerBIServiceAccount -ServicePrincipal -Credential $credential -TenantId "$(POWERBI_TENANT_ID)"
                
                # Run validation queries
                Write-Host "Running validation tests..."
                # Add your test logic here

          - task: PowerShell@2
            displayName: 'Validate Data Refresh'
            inputs:
              targetType: 'inline'
              script: |
                Write-Host "Validating data refresh configuration..."
                # Add refresh validation logic

`;
  }

  if (selectedStages.includes("deploy")) {
    yaml += `  - stage: Deploy
    displayName: 'Deploy to ${environment || "Production"}'
    ${selectedStages.includes("test") ? "dependsOn: Test" : selectedStages.includes("build") ? "dependsOn: Build" : ""}
    condition: succeeded()
    jobs:
      - deployment: DeployPowerBI
        displayName: 'Deploy Power BI Artifacts'
        environment: '${environment || "production"}'
        strategy:
          runOnce:
            deploy:
              steps:
                - task: DownloadBuildArtifacts@1
                  inputs:
                    buildType: 'current'
                    downloadType: 'single'
                    artifactName: 'powerbi-artifacts'
                    downloadPath: '$(System.ArtifactsDirectory)'

${enablePreDeployScript ? `                - task: PowerShell@2
                  displayName: 'Pre-Deployment Script'
                  inputs:
                    targetType: 'inline'
                    script: |
                      ${preDeployScript || "# Pre-deployment tasks\\n                      Write-Host 'Running pre-deployment script...'"}

` : ""}                - task: PowerShell@2
                  displayName: 'Connect to Power BI Service'
                  inputs:
                    targetType: 'inline'
                    script: |
                      $securePassword = ConvertTo-SecureString "$(POWERBI_CLIENT_SECRET)" -AsPlainText -Force
                      $credential = New-Object System.Management.Automation.PSCredential ("$(POWERBI_CLIENT_ID)", $securePassword)
                      Connect-PowerBIServiceAccount -ServicePrincipal -Credential $credential -TenantId "$(POWERBI_TENANT_ID)"
                      Write-Host "Connected to Power BI Service"

                - task: PowerShell@2
                  displayName: 'Deploy ${pipelineType === "dataset" ? "Datasets" : pipelineType === "report" ? "Reports" : pipelineType === "tabular-model" ? "Tabular Models" : "Fabric Workspace"}'
                  inputs:
                    targetType: 'inline'
                    script: |
                      $workspaceId = "$(POWERBI_WORKSPACE_ID)"
                      ${pipelineType === "dataset" ? `
                      # Deploy Power BI Datasets
                      $datasets = Get-ChildItem -Path "$(System.ArtifactsDirectory)/powerbi-artifacts/datasets" -Filter "*.pbix"
                      foreach ($dataset in $datasets) {
                          Write-Host "Deploying dataset: $($dataset.Name)"
                          New-PowerBIReport -Path $dataset.FullName -WorkspaceId $workspaceId -ConflictAction CreateOrOverwrite
                      }` : ""}
                      ${pipelineType === "report" ? `
                      # Deploy Power BI Reports
                      $reports = Get-ChildItem -Path "$(System.ArtifactsDirectory)/powerbi-artifacts/reports" -Filter "*.pbix"
                      foreach ($report in $reports) {
                          Write-Host "Deploying report: $($report.Name)"
                          New-PowerBIReport -Path $report.FullName -WorkspaceId $workspaceId -ConflictAction CreateOrOverwrite
                      }` : ""}
                      ${pipelineType === "tabular-model" ? `
                      # Deploy Tabular Models using XMLA endpoint
                      $connectionString = "Data Source=powerbi://api.powerbi.com/v1.0/myorg/$workspaceName;Initial Catalog=$modelName"
                      # Use Tabular Editor or AMO to deploy the model
                      Write-Host "Deploying tabular model via XMLA endpoint"` : ""}
                      ${pipelineType === "fabric-workspace" ? `
                      # Deploy to Fabric Workspace
                      Write-Host "Deploying to Microsoft Fabric workspace..."
                      # Use Fabric REST APIs for deployment
                      $fabricConfig = Get-Content "$(System.ArtifactsDirectory)/powerbi-artifacts/fabric-config.json" | ConvertFrom-Json
                      # Process and deploy Fabric items` : ""}

                - task: PowerShell@2
                  displayName: 'Trigger Dataset Refresh'
                  inputs:
                    targetType: 'inline'
                    script: |
                      # Trigger refresh for deployed datasets
                      $datasets = Get-PowerBIDataset -WorkspaceId "$(POWERBI_WORKSPACE_ID)"
                      foreach ($dataset in $datasets) {
                          Write-Host "Triggering refresh for: $($dataset.Name)"
                          Invoke-PowerBIRestMethod -Url "groups/$(POWERBI_WORKSPACE_ID)/datasets/$($dataset.Id)/refreshes" -Method Post
                      }

${enablePostDeployScript ? `                - task: PowerShell@2
                  displayName: 'Post-Deployment Script'
                  inputs:
                    targetType: 'inline'
                    script: |
                      ${postDeployScript || "# Post-deployment tasks\\n                      Write-Host 'Running post-deployment script...'"}
` : ""}
`;
  }

  return yaml;
}

function generateGitHubActionsYaml(config: PipelineConfig): string {
  const { pipelineType, stages: selectedStages, workspaceName, environment, enablePreDeployScript, enablePostDeployScript, preDeployScript, postDeployScript } = config;

  const pipelineNames: Record<PipelineType, string> = {
    "dataset": "Power BI Dataset Deployment",
    "tabular-model": "Tabular Model Deployment",
    "report": "Power BI Report Deployment",
    "fabric-workspace": "Fabric Workspace Deployment"
  };

  let yaml = `# GitHub Actions Workflow - ${pipelineNames[pipelineType]}
# Generated by CI/CD Template Generator

name: ${pipelineNames[pipelineType]}

on:
  push:
    branches:
      - main
      - 'release/**'
  pull_request:
    branches:
      - main
  workflow_dispatch:

env:
  WORKSPACE_NAME: '${workspaceName || "${{ secrets.POWERBI_WORKSPACE_NAME }}"}'
  ENVIRONMENT: '${environment || "production"}'

jobs:
`;

  if (selectedStages.includes("build")) {
    yaml += `  build:
    name: Build & Validate
    runs-on: windows-latest
    steps:
      - name: Checkout Repository
        uses: actions/checkout@v4

      - name: Install Power BI Cmdlets
        shell: pwsh
        run: |
          Install-Module -Name MicrosoftPowerBIMgmt -Scope CurrentUser -Force
          Write-Host "Power BI Management module installed"

      - name: Validate Artifacts
        shell: pwsh
        run: |
          ${pipelineType === "dataset" ? `
          $datasets = Get-ChildItem -Path "./datasets" -Filter "*.pbix" -Recurse
          if ($datasets.Count -eq 0) {
              Write-Error "No dataset files found"
              exit 1
          }
          Write-Host "Found $($datasets.Count) dataset(s) to deploy"` : ""}
          ${pipelineType === "report" ? `
          $reports = Get-ChildItem -Path "./reports" -Filter "*.pbix" -Recurse
          if ($reports.Count -eq 0) {
              Write-Error "No report files found"
              exit 1
          }
          Write-Host "Found $($reports.Count) report(s) to deploy"` : ""}
          ${pipelineType === "tabular-model" ? `
          $models = Get-ChildItem -Path "./models" -Filter "*.bim" -Recurse
          if ($models.Count -eq 0) {
              Write-Error "No tabular model files found"
              exit 1
          }
          Write-Host "Found $($models.Count) model(s) to deploy"` : ""}
          ${pipelineType === "fabric-workspace" ? `
          if (-not (Test-Path "./fabric-config.json")) {
              Write-Error "Fabric configuration file not found"
              exit 1
          }
          Write-Host "Fabric configuration validated"` : ""}

      - name: Upload Artifacts
        uses: actions/upload-artifact@v4
        with:
          name: powerbi-artifacts
          path: .
          retention-days: 5

`;
  }

  if (selectedStages.includes("test")) {
    yaml += `  test:
    name: Test & Validate
    runs-on: windows-latest
    ${selectedStages.includes("build") ? "needs: build" : ""}
    steps:
      - name: Download Artifacts
        uses: actions/download-artifact@v4
        with:
          name: powerbi-artifacts

      - name: Install Power BI Cmdlets
        shell: pwsh
        run: |
          Install-Module -Name MicrosoftPowerBIMgmt -Scope CurrentUser -Force

      - name: Run Validation Tests
        shell: pwsh
        env:
          POWERBI_CLIENT_ID: \${{ secrets.POWERBI_CLIENT_ID }}
          POWERBI_CLIENT_SECRET: \${{ secrets.POWERBI_CLIENT_SECRET }}
          POWERBI_TENANT_ID: \${{ secrets.POWERBI_TENANT_ID }}
        run: |
          $securePassword = ConvertTo-SecureString $env:POWERBI_CLIENT_SECRET -AsPlainText -Force
          $credential = New-Object System.Management.Automation.PSCredential ($env:POWERBI_CLIENT_ID, $securePassword)
          Connect-PowerBIServiceAccount -ServicePrincipal -Credential $credential -TenantId $env:POWERBI_TENANT_ID
          
          Write-Host "Running validation tests..."
          # Add your test logic here

`;
  }

  if (selectedStages.includes("deploy")) {
    yaml += `  deploy:
    name: Deploy to ${environment || "Production"}
    runs-on: windows-latest
    ${selectedStages.includes("test") ? "needs: test" : selectedStages.includes("build") ? "needs: build" : ""}
    environment: ${environment || "production"}
    steps:
      - name: Download Artifacts
        uses: actions/download-artifact@v4
        with:
          name: powerbi-artifacts

      - name: Install Power BI Cmdlets
        shell: pwsh
        run: |
          Install-Module -Name MicrosoftPowerBIMgmt -Scope CurrentUser -Force

${enablePreDeployScript ? `      - name: Pre-Deployment Script
        shell: pwsh
        run: |
          ${preDeployScript || "# Pre-deployment tasks\\n          Write-Host 'Running pre-deployment script...'"}

` : ""}      - name: Connect to Power BI
        shell: pwsh
        env:
          POWERBI_CLIENT_ID: \${{ secrets.POWERBI_CLIENT_ID }}
          POWERBI_CLIENT_SECRET: \${{ secrets.POWERBI_CLIENT_SECRET }}
          POWERBI_TENANT_ID: \${{ secrets.POWERBI_TENANT_ID }}
        run: |
          $securePassword = ConvertTo-SecureString $env:POWERBI_CLIENT_SECRET -AsPlainText -Force
          $credential = New-Object System.Management.Automation.PSCredential ($env:POWERBI_CLIENT_ID, $securePassword)
          Connect-PowerBIServiceAccount -ServicePrincipal -Credential $credential -TenantId $env:POWERBI_TENANT_ID
          Write-Host "Connected to Power BI Service"

      - name: Deploy Power BI Artifacts
        shell: pwsh
        env:
          POWERBI_WORKSPACE_ID: \${{ secrets.POWERBI_WORKSPACE_ID }}
        run: |
          $workspaceId = $env:POWERBI_WORKSPACE_ID
          ${pipelineType === "dataset" ? `
          # Deploy Power BI Datasets
          $datasets = Get-ChildItem -Path "./datasets" -Filter "*.pbix"
          foreach ($dataset in $datasets) {
              Write-Host "Deploying dataset: $($dataset.Name)"
              New-PowerBIReport -Path $dataset.FullName -WorkspaceId $workspaceId -ConflictAction CreateOrOverwrite
          }` : ""}
          ${pipelineType === "report" ? `
          # Deploy Power BI Reports
          $reports = Get-ChildItem -Path "./reports" -Filter "*.pbix"
          foreach ($report in $reports) {
              Write-Host "Deploying report: $($report.Name)"
              New-PowerBIReport -Path $report.FullName -WorkspaceId $workspaceId -ConflictAction CreateOrOverwrite
          }` : ""}
          ${pipelineType === "tabular-model" ? `
          # Deploy Tabular Models
          Write-Host "Deploying tabular model via XMLA endpoint"
          # Use Tabular Editor CLI or AMO` : ""}
          ${pipelineType === "fabric-workspace" ? `
          # Deploy to Fabric Workspace
          Write-Host "Deploying to Microsoft Fabric workspace..."
          $fabricConfig = Get-Content "./fabric-config.json" | ConvertFrom-Json` : ""}

      - name: Trigger Dataset Refresh
        shell: pwsh
        env:
          POWERBI_WORKSPACE_ID: \${{ secrets.POWERBI_WORKSPACE_ID }}
        run: |
          $datasets = Get-PowerBIDataset -WorkspaceId $env:POWERBI_WORKSPACE_ID
          foreach ($dataset in $datasets) {
              Write-Host "Triggering refresh for: $($dataset.Name)"
              Invoke-PowerBIRestMethod -Url "groups/$env:POWERBI_WORKSPACE_ID/datasets/$($dataset.Id)/refreshes" -Method Post
          }

${enablePostDeployScript ? `      - name: Post-Deployment Script
        shell: pwsh
        run: |
          ${postDeployScript || "# Post-deployment tasks\\n          Write-Host 'Running post-deployment script...'"}
` : ""}
`;
  }

  return yaml;
}

function generateGitLabCIYaml(config: PipelineConfig): string {
  const { pipelineType, stages: selectedStages, workspaceName, environment, enablePreDeployScript, enablePostDeployScript, preDeployScript, postDeployScript } = config;

  const pipelineNames: Record<PipelineType, string> = {
    "dataset": "Power BI Dataset Deployment",
    "tabular-model": "Tabular Model Deployment",
    "report": "Power BI Report Deployment",
    "fabric-workspace": "Fabric Workspace Deployment"
  };

  let yaml = `# GitLab CI/CD Pipeline - ${pipelineNames[pipelineType]}
# Generated by CI/CD Template Generator

image: mcr.microsoft.com/powershell:latest

variables:
  WORKSPACE_NAME: '${workspaceName || "$POWERBI_WORKSPACE_NAME"}'
  ENVIRONMENT: '${environment || "production"}'

stages:
${selectedStages.map(s => `  - ${s}`).join("\n")}

before_script:
  - pwsh -Command "Install-Module -Name MicrosoftPowerBIMgmt -Scope CurrentUser -Force -AllowClobber"

`;

  if (selectedStages.includes("build")) {
    yaml += `build:
  stage: build
  script:
    - |
      pwsh -Command "
        ${pipelineType === "dataset" ? `
        \\$datasets = Get-ChildItem -Path './datasets' -Filter '*.pbix' -Recurse
        if (\\$datasets.Count -eq 0) {
            Write-Error 'No dataset files found'
            exit 1
        }
        Write-Host \\"Found \\$(\\$datasets.Count) dataset(s) to deploy\\"` : ""}
        ${pipelineType === "report" ? `
        \\$reports = Get-ChildItem -Path './reports' -Filter '*.pbix' -Recurse
        if (\\$reports.Count -eq 0) {
            Write-Error 'No report files found'
            exit 1
        }
        Write-Host \\"Found \\$(\\$reports.Count) report(s) to deploy\\"` : ""}
        ${pipelineType === "tabular-model" ? `
        \\$models = Get-ChildItem -Path './models' -Filter '*.bim' -Recurse
        if (\\$models.Count -eq 0) {
            Write-Error 'No tabular model files found'
            exit 1
        }
        Write-Host \\"Found \\$(\\$models.Count) model(s) to deploy\\"` : ""}
        ${pipelineType === "fabric-workspace" ? `
        if (-not (Test-Path './fabric-config.json')) {
            Write-Error 'Fabric configuration file not found'
            exit 1
        }
        Write-Host 'Fabric configuration validated'` : ""}
      "
  artifacts:
    paths:
      - .
    expire_in: 1 day

`;
  }

  if (selectedStages.includes("test")) {
    yaml += `test:
  stage: test
  ${selectedStages.includes("build") ? "needs:\n    - build" : ""}
  script:
    - |
      pwsh -Command "
        \\$securePassword = ConvertTo-SecureString \\$env:POWERBI_CLIENT_SECRET -AsPlainText -Force
        \\$credential = New-Object System.Management.Automation.PSCredential (\\$env:POWERBI_CLIENT_ID, \\$securePassword)
        Connect-PowerBIServiceAccount -ServicePrincipal -Credential \\$credential -TenantId \\$env:POWERBI_TENANT_ID
        
        Write-Host 'Running validation tests...'
        # Add your test logic here
      "

`;
  }

  if (selectedStages.includes("deploy")) {
    yaml += `deploy:
  stage: deploy
  ${selectedStages.includes("test") ? "needs:\n    - test" : selectedStages.includes("build") ? "needs:\n    - build" : ""}
  environment:
    name: ${environment || "production"}
  rules:
    - if: $CI_COMMIT_BRANCH == "main"
      when: manual
    - if: $CI_COMMIT_TAG
      when: always
  script:
${enablePreDeployScript ? `    - |
      pwsh -Command "
        ${preDeployScript || "# Pre-deployment tasks\\n        Write-Host 'Running pre-deployment script...'"}
      "
` : ""}    - |
      pwsh -Command "
        \\$securePassword = ConvertTo-SecureString \\$env:POWERBI_CLIENT_SECRET -AsPlainText -Force
        \\$credential = New-Object System.Management.Automation.PSCredential (\\$env:POWERBI_CLIENT_ID, \\$securePassword)
        Connect-PowerBIServiceAccount -ServicePrincipal -Credential \\$credential -TenantId \\$env:POWERBI_TENANT_ID
        Write-Host 'Connected to Power BI Service'
        
        \\$workspaceId = \\$env:POWERBI_WORKSPACE_ID
        ${pipelineType === "dataset" ? `
        # Deploy Power BI Datasets
        \\$datasets = Get-ChildItem -Path './datasets' -Filter '*.pbix'
        foreach (\\$dataset in \\$datasets) {
            Write-Host \\"Deploying dataset: \\$(\\$dataset.Name)\\"
            New-PowerBIReport -Path \\$dataset.FullName -WorkspaceId \\$workspaceId -ConflictAction CreateOrOverwrite
        }` : ""}
        ${pipelineType === "report" ? `
        # Deploy Power BI Reports
        \\$reports = Get-ChildItem -Path './reports' -Filter '*.pbix'
        foreach (\\$report in \\$reports) {
            Write-Host \\"Deploying report: \\$(\\$report.Name)\\"
            New-PowerBIReport -Path \\$report.FullName -WorkspaceId \\$workspaceId -ConflictAction CreateOrOverwrite
        }` : ""}
        ${pipelineType === "tabular-model" ? `
        # Deploy Tabular Models
        Write-Host 'Deploying tabular model via XMLA endpoint'` : ""}
        ${pipelineType === "fabric-workspace" ? `
        # Deploy to Fabric Workspace
        Write-Host 'Deploying to Microsoft Fabric workspace...'
        \\$fabricConfig = Get-Content './fabric-config.json' | ConvertFrom-Json` : ""}
        
        # Trigger refresh
        \\$datasets = Get-PowerBIDataset -WorkspaceId \\$workspaceId
        foreach (\\$dataset in \\$datasets) {
            Write-Host \\"Triggering refresh for: \\$(\\$dataset.Name)\\"
            Invoke-PowerBIRestMethod -Url \\"groups/\\$workspaceId/datasets/\\$(\\$dataset.Id)/refreshes\\" -Method Post
        }
      "
${enablePostDeployScript ? `    - |
      pwsh -Command "
        ${postDeployScript || "# Post-deployment tasks\\n        Write-Host 'Running post-deployment script...'"}
      "
` : ""}
`;
  }

  return yaml;
}

export default function CicdTemplateGenerator() {
  const { toast } = useToast();
  const [config, setConfig] = useState<PipelineConfig>({
    platform: "azure-devops",
    pipelineType: "dataset",
    stages: ["build", "test", "deploy"],
    workspaceName: "",
    environment: "production",
    enablePreDeployScript: false,
    enablePostDeployScript: false,
    preDeployScript: "",
    postDeployScript: ""
  });
  const [generatedYaml, setGeneratedYaml] = useState<string>("");
  const [activeTab, setActiveTab] = useState("configure");
  const [validation, setValidation] = useState<CicdValidateResult | null>(null);

  const validateMutation = useMutation<CicdValidateResult, Error, CicdConfigInput>({
    mutationFn: async (cfg) => {
      const res = await apiRequest("POST", "/api/analytics/cicd-template-validate", cfg);
      return (await res.json()) as CicdValidateResult;
    },
    onSuccess: (data) => setValidation(data),
  });

  const handleGenerate = () => {
    if (config.stages.length === 0) {
      toast({
        title: "No stages selected",
        description: "Please select at least one pipeline stage",
        variant: "destructive"
      });
      return;
    }

    const yaml = generatePipelineYaml(config);
    setGeneratedYaml(yaml);
    setActiveTab("output");
    validateMutation.mutate({
      platform: config.platform,
      pipelineType: config.pipelineType,
      stages: config.stages,
      workspaceName: config.workspaceName,
      environment: config.environment,
      enablePreDeployScript: config.enablePreDeployScript,
      enablePostDeployScript: config.enablePostDeployScript,
      preDeployScript: config.preDeployScript,
      postDeployScript: config.postDeployScript,
    });
    toast({
      title: "Pipeline generated",
      description: `${platforms.find(p => p.id === config.platform)?.name} pipeline template ready`
    });
  };

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
    toast({
      title: "Copied to clipboard",
      description: "Pipeline YAML copied successfully"
    });
  };

  const downloadYaml = () => {
    if (!generatedYaml) return;
    const filename = config.platform === "github-actions" 
      ? "deploy-powerbi.yml"
      : config.platform === "gitlab-ci"
        ? ".gitlab-ci.yml"
        : "azure-pipelines.yml";
    const blob = new Blob([generatedYaml], { type: "text/yaml" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const toggleStage = (stageId: Stage) => {
    setConfig(prev => ({
      ...prev,
      stages: prev.stages.includes(stageId)
        ? prev.stages.filter(s => s !== stageId)
        : [...prev.stages, stageId]
    }));
  };

  const currentSecrets = environmentSecrets[config.platform];
  const currentInstructions = platformSetupInstructions[config.platform];

  return (
    <div className="container mx-auto p-6 max-w-7xl">
      <div className="mb-8">
        <div className="flex items-center gap-3 mb-2">
          <GitBranch className="h-8 w-8 text-orange-500" />
          <h1 className="text-3xl font-bold" data-testid="text-page-title">CI/CD Template Generator</h1>
          <Badge variant="default" className="bg-orange-500">Power BI DevOps</Badge>
        </div>
        <p className="text-muted-foreground text-lg">
          Generate CI/CD pipeline templates for automated Power BI deployments
        </p>
      </div>

      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList className="grid w-full grid-cols-4 mb-6" data-testid="tabs-main">
          <TabsTrigger value="configure" data-testid="tab-configure">
            <Settings className="h-4 w-4 mr-2" />
            Configure
          </TabsTrigger>
          <TabsTrigger value="output" data-testid="tab-output">
            <FileCode className="h-4 w-4 mr-2" />
            Generated YAML
          </TabsTrigger>
          <TabsTrigger value="secrets" data-testid="tab-secrets">
            <Key className="h-4 w-4 mr-2" />
            Secrets
          </TabsTrigger>
          <TabsTrigger value="setup" data-testid="tab-setup">
            <BookOpen className="h-4 w-4 mr-2" />
            Setup Guide
          </TabsTrigger>
        </TabsList>

        <TabsContent value="configure">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Rocket className="h-5 w-5 text-orange-500" />
                  Platform & Pipeline Type
                </CardTitle>
                <CardDescription>
                  Select your CI/CD platform and deployment type
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                <div>
                  <Label className="text-sm font-medium mb-3 block">CI/CD Platform</Label>
                  <div className="grid grid-cols-3 gap-3">
                    {platforms.map(platform => {
                      const Icon = platform.icon;
                      const isSelected = config.platform === platform.id;
                      return (
                        <Button
                          key={platform.id}
                          variant={isSelected ? "default" : "outline"}
                          className={`flex flex-col h-auto py-4 ${isSelected ? "bg-orange-500 hover:bg-orange-600" : ""}`}
                          onClick={() => setConfig(prev => ({ ...prev, platform: platform.id }))}
                          data-testid={`button-platform-${platform.id}`}
                        >
                          <Icon className={`h-6 w-6 mb-2 ${isSelected ? "text-white" : platform.color}`} />
                          <span className="text-xs">{platform.name}</span>
                        </Button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <Label className="text-sm font-medium mb-3 block">Pipeline Type</Label>
                  <div className="space-y-2">
                    {pipelineTypes.map(type => {
                      const Icon = type.icon;
                      const isSelected = config.pipelineType === type.id;
                      return (
                        <div
                          key={type.id}
                          className={`flex items-center gap-3 p-3 rounded-md border cursor-pointer transition-colors ${
                            isSelected 
                              ? "bg-orange-500/10 border-orange-500" 
                              : "hover:bg-muted"
                          }`}
                          onClick={() => setConfig(prev => ({ ...prev, pipelineType: type.id }))}
                          data-testid={`select-pipeline-${type.id}`}
                        >
                          <Icon className={`h-5 w-5 ${isSelected ? "text-orange-500" : "text-muted-foreground"}`} />
                          <div className="flex-1">
                            <div className={`font-medium ${isSelected ? "text-orange-500" : ""}`}>{type.name}</div>
                            <div className="text-xs text-muted-foreground">{type.description}</div>
                          </div>
                          {isSelected && <CheckCircle2 className="h-5 w-5 text-orange-500" />}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Layers className="h-5 w-5 text-orange-500" />
                  Pipeline Stages
                </CardTitle>
                <CardDescription>
                  Configure the stages in your deployment pipeline
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                <div>
                  <Label className="text-sm font-medium mb-3 block">Active Stages</Label>
                  <div className="space-y-3">
                    {stages.map(stage => {
                      const isEnabled = config.stages.includes(stage.id);
                      return (
                        <div
                          key={stage.id}
                          className={`flex items-center justify-between p-3 rounded-md border ${
                            isEnabled ? "bg-orange-500/10 border-orange-500" : ""
                          }`}
                        >
                          <div className="flex items-center gap-3">
                            <Terminal className={`h-4 w-4 ${isEnabled ? "text-orange-500" : "text-muted-foreground"}`} />
                            <div>
                              <div className="font-medium">{stage.name}</div>
                              <div className="text-xs text-muted-foreground">{stage.description}</div>
                            </div>
                          </div>
                          <Switch
                            checked={isEnabled}
                            onCheckedChange={() => toggleStage(stage.id)}
                            data-testid={`switch-stage-${stage.id}`}
                          />
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-4">
                  <div>
                    <Label htmlFor="workspace" className="text-sm font-medium">Workspace Name</Label>
                    <Input
                      id="workspace"
                      placeholder="e.g., Sales Analytics Workspace"
                      value={config.workspaceName}
                      onChange={(e) => setConfig(prev => ({ ...prev, workspaceName: e.target.value }))}
                      className="mt-1"
                      data-testid="input-workspace-name"
                    />
                  </div>

                  <div>
                    <Label htmlFor="environment" className="text-sm font-medium">Target Environment</Label>
                    <Select
                      value={config.environment}
                      onValueChange={(value) => setConfig(prev => ({ ...prev, environment: value }))}
                    >
                      <SelectTrigger id="environment" className="mt-1" data-testid="select-environment">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="development">Development</SelectItem>
                        <SelectItem value="staging">Staging</SelectItem>
                        <SelectItem value="production">Production</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card className="lg:col-span-2">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Terminal className="h-5 w-5 text-orange-500" />
                  Deployment Scripts
                </CardTitle>
                <CardDescription>
                  Add custom pre and post deployment scripts
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <div className="space-y-4">
                    <div className="flex items-center justify-between">
                      <Label className="text-sm font-medium">Pre-Deployment Script</Label>
                      <Switch
                        checked={config.enablePreDeployScript}
                        onCheckedChange={(checked) => setConfig(prev => ({ ...prev, enablePreDeployScript: checked }))}
                        data-testid="switch-pre-deploy"
                      />
                    </div>
                    {config.enablePreDeployScript && (
                      <Input
                        placeholder="Write-Host 'Pre-deployment tasks...'"
                        value={config.preDeployScript}
                        onChange={(e) => setConfig(prev => ({ ...prev, preDeployScript: e.target.value }))}
                        data-testid="input-pre-deploy-script"
                      />
                    )}
                  </div>

                  <div className="space-y-4">
                    <div className="flex items-center justify-between">
                      <Label className="text-sm font-medium">Post-Deployment Script</Label>
                      <Switch
                        checked={config.enablePostDeployScript}
                        onCheckedChange={(checked) => setConfig(prev => ({ ...prev, enablePostDeployScript: checked }))}
                        data-testid="switch-post-deploy"
                      />
                    </div>
                    {config.enablePostDeployScript && (
                      <Input
                        placeholder="Write-Host 'Post-deployment cleanup...'"
                        value={config.postDeployScript}
                        onChange={(e) => setConfig(prev => ({ ...prev, postDeployScript: e.target.value }))}
                        data-testid="input-post-deploy-script"
                      />
                    )}
                  </div>
                </div>

                <div className="mt-6 flex justify-end">
                  <Button
                    onClick={handleGenerate}
                    size="lg"
                    className="bg-orange-500 hover:bg-orange-600"
                    data-testid="button-generate"
                  >
                    <Play className="h-4 w-4 mr-2" />
                    Generate Pipeline
                  </Button>
                </div>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="output">
          {validation && (
            <Card className="mb-4" data-testid="card-validation-summary">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Shield className="h-5 w-5 text-blue-500" />
                  Pipeline Validation
                </CardTitle>
                <CardDescription>
                  {validation.validationIssues.length === 0
                    ? "No validation issues detected."
                    : `${validation.validationIssues.length} issue(s) found — estimated run time ~${validation.summary.estimatedRunMinutes} min.`}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                {validation.validationIssues.length > 0 && (
                  <div className="space-y-2" data-testid="list-validation-issues">
                    {validation.validationIssues.map((issue, i) => (
                      <div
                        key={i}
                        className="flex items-start gap-2 text-sm"
                        data-testid={`validation-issue-${issue.id}`}
                      >
                        <Badge
                          variant={
                            issue.severity === "critical"
                              ? "destructive"
                              : issue.severity === "warning"
                              ? "secondary"
                              : "outline"
                          }
                          className="uppercase"
                        >
                          {issue.severity}
                        </Badge>
                        <span className="text-muted-foreground">{issue.message}</span>
                      </div>
                    ))}
                  </div>
                )}
                {validation.recommendations.length > 0 && (
                  <div className="space-y-1 pt-2 border-t" data-testid="list-validation-recommendations">
                    <div className="text-sm font-semibold">Recommendations</div>
                    {validation.recommendations.map((rec, i) => (
                      <div key={i} className="text-sm text-muted-foreground">• {rec}</div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          )}
          <Card>
            <CardHeader className="flex flex-row items-center justify-between flex-wrap gap-2">
              <div>
                <CardTitle className="flex items-center gap-2">
                  <FileCode className="h-5 w-5 text-orange-500" />
                  Generated Pipeline YAML
                </CardTitle>
                <CardDescription>
                  {config.platform === "azure-devops" && "azure-pipelines.yml"}
                  {config.platform === "github-actions" && ".github/workflows/deploy-powerbi.yml"}
                  {config.platform === "gitlab-ci" && ".gitlab-ci.yml"}
                </CardDescription>
              </div>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => copyToClipboard(generatedYaml)}
                  disabled={!generatedYaml}
                  data-testid="button-copy-yaml"
                >
                  <Copy className="h-4 w-4 mr-2" />
                  Copy
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={downloadYaml}
                  disabled={!generatedYaml}
                  data-testid="button-download-yaml"
                >
                  <Download className="h-4 w-4 mr-2" />
                  Download
                </Button>
              </div>
            </CardHeader>
            <CardContent>
              {generatedYaml ? (
                <ScrollArea className="h-[600px] w-full rounded-md border bg-slate-950 p-4">
                  <pre className="text-sm font-mono text-slate-50">
                    <code data-testid="code-yaml-output">{generatedYaml}</code>
                  </pre>
                </ScrollArea>
              ) : (
                <div className="flex flex-col items-center justify-center h-64 text-muted-foreground">
                  <FileCode className="h-12 w-12 mb-4 opacity-50" />
                  <p>Configure your pipeline and click "Generate Pipeline" to see the YAML output</p>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="secrets">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Shield className="h-5 w-5 text-orange-500" />
                Required Secrets & Variables
              </CardTitle>
              <CardDescription>
                Configure these secrets in your {platforms.find(p => p.id === config.platform)?.name} environment
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="space-y-4">
                {currentSecrets.map((secret, idx) => (
                  <div
                    key={secret.name}
                    className="flex items-start gap-4 p-4 rounded-md border bg-orange-500/5"
                    data-testid={`secret-row-${idx + 1}`}
                  >
                    <Key className="h-5 w-5 text-orange-500 mt-0.5" />
                    <div className="flex-1 space-y-1">
                      <div className="flex items-center gap-2">
                        <code className="font-mono text-sm font-semibold text-orange-600 dark:text-orange-400">{secret.name}</code>
                        <Badge variant="outline" className="text-xs">Required</Badge>
                      </div>
                      <p className="text-sm text-muted-foreground">{secret.description}</p>
                      <p className="text-xs text-muted-foreground font-mono bg-muted px-2 py-1 rounded inline-block">
                        Example: {secret.example}
                      </p>
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => copyToClipboard(secret.name)}
                      data-testid={`button-copy-secret-${secret.name.toLowerCase().replace(/_/g, '-')}`}
                    >
                      <Copy className="h-4 w-4" />
                    </Button>
                  </div>
                ))}
              </div>

              <div className="mt-6 p-4 rounded-md bg-muted">
                <h4 className="font-medium mb-2 flex items-center gap-2">
                  <Shield className="h-4 w-4" />
                  Security Best Practices
                </h4>
                <ul className="text-sm text-muted-foreground space-y-1">
                  <li className="flex items-center gap-2">
                    <ChevronRight className="h-3 w-3" />
                    Never commit secrets to your repository
                  </li>
                  <li className="flex items-center gap-2">
                    <ChevronRight className="h-3 w-3" />
                    Use environment-specific secrets for each deployment stage
                  </li>
                  <li className="flex items-center gap-2">
                    <ChevronRight className="h-3 w-3" />
                    Rotate client secrets regularly (recommended: every 90 days)
                  </li>
                  <li className="flex items-center gap-2">
                    <ChevronRight className="h-3 w-3" />
                    Use least-privilege access for service principals
                  </li>
                </ul>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="setup">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <BookOpen className="h-5 w-5 text-orange-500" />
                Setup Instructions for {platforms.find(p => p.id === config.platform)?.name}
              </CardTitle>
              <CardDescription>
                Step-by-step guide to configure your CI/CD pipeline
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Accordion type="single" collapsible className="w-full" data-testid="accordion-setup">
                {currentInstructions.map((section, idx) => (
                  <AccordionItem key={idx} value={`item-${idx}`}>
                    <AccordionTrigger
                      className="text-left"
                      data-testid={`accordion-trigger-${idx + 1}`}
                    >
                      <div className="flex items-center gap-2">
                        <Badge variant="outline" className="bg-orange-500/10 text-orange-500 border-orange-500">
                          {idx + 1}
                        </Badge>
                        {section.title.replace(/^\d+\.\s*/, '')}
                      </div>
                    </AccordionTrigger>
                    <AccordionContent>
                      <ul className="space-y-2 pl-6">
                        {section.steps.map((step, stepIdx) => (
                          <li
                            key={stepIdx}
                            className="flex items-start gap-2 text-sm text-muted-foreground"
                            data-testid={`setup-step-${idx + 1}-${stepIdx + 1}`}
                          >
                            <ChevronRight className="h-4 w-4 mt-0.5 text-orange-500" />
                            {step}
                          </li>
                        ))}
                      </ul>
                    </AccordionContent>
                  </AccordionItem>
                ))}
              </Accordion>

              <div className="mt-6 grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="p-4 rounded-md bg-orange-500/10 border border-orange-500/20">
                  <h4 className="font-medium mb-2 flex items-center gap-2 text-orange-600 dark:text-orange-400">
                    <CheckCircle2 className="h-4 w-4" />
                    Prerequisites
                  </h4>
                  <ul className="text-sm text-muted-foreground space-y-1">
                    <li>Azure AD Application registration</li>
                    <li>Power BI Pro or Premium license</li>
                    <li>Workspace Admin permissions</li>
                    <li>Repository with write access</li>
                  </ul>
                </div>

                <div className="p-4 rounded-md bg-muted">
                  <h4 className="font-medium mb-2 flex items-center gap-2">
                    <Terminal className="h-4 w-4" />
                    Helpful Resources
                  </h4>
                  <ul className="text-sm text-muted-foreground space-y-1">
                    <li>Power BI REST API Documentation</li>
                    <li>Azure DevOps Power BI Extension</li>
                    <li>MicrosoftPowerBIMgmt PowerShell Module</li>
                    <li>Fabric API Reference</li>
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

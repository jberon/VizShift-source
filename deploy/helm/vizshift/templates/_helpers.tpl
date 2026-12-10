{{/*
Expand the name of the chart.
*/}}
{{- define "vizshift.name" -}}
{{- default .Chart.Name .Values.nameOverride | trunc 63 | trimSuffix "-" -}}
{{- end -}}

{{/*
Fully qualified app name. Truncated at 63 chars (k8s DNS label limit).
*/}}
{{- define "vizshift.fullname" -}}
{{- if .Values.fullnameOverride -}}
{{- .Values.fullnameOverride | trunc 63 | trimSuffix "-" -}}
{{- else -}}
{{- $name := default .Chart.Name .Values.nameOverride -}}
{{- if contains $name .Release.Name -}}
{{- .Release.Name | trunc 63 | trimSuffix "-" -}}
{{- else -}}
{{- printf "%s-%s" .Release.Name $name | trunc 63 | trimSuffix "-" -}}
{{- end -}}
{{- end -}}
{{- end -}}

{{- define "vizshift.chart" -}}
{{- printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" | trunc 63 | trimSuffix "-" -}}
{{- end -}}

{{/*
Common labels merged onto every resource. Component label is set per-template.
*/}}
{{- define "vizshift.labels" -}}
helm.sh/chart: {{ include "vizshift.chart" . }}
{{ include "vizshift.selectorLabels" . }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
{{- with .Values.global.labels }}
{{ toYaml . }}
{{- end }}
{{- end -}}

{{- define "vizshift.selectorLabels" -}}
app.kubernetes.io/name: {{ include "vizshift.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end -}}

{{- define "vizshift.serviceAccountName" -}}
{{- if .Values.serviceAccount.create -}}
{{- default (include "vizshift.fullname" .) .Values.serviceAccount.name -}}
{{- else -}}
{{- default "default" .Values.serviceAccount.name -}}
{{- end -}}
{{- end -}}

{{/*
Resolve the sole image reference used by every workload. A digest wins.
*/}}
{{- define "vizshift.image" -}}
{{- $repo := printf "%s/%s" .Values.global.imageRegistry .Values.image.repository -}}
{{- if .Values.image.digest -}}
{{- printf "%s@%s" $repo .Values.image.digest -}}
{{- else -}}
{{- printf "%s:%s" $repo (default .Chart.AppVersion .Values.image.tag) -}}
{{- end -}}
{{- end -}}

{{/*
Name of the Secret object that holds the synced Vault keys (or the
chart-managed Secret in dev/CI). Both code paths consume the same name.
*/}}
{{- define "vizshift.secretName" -}}
{{ include "vizshift.fullname" . }}-secret
{{- end -}}

{{- define "vizshift.configMapName" -}}
{{ include "vizshift.fullname" . }}-config
{{- end -}}

{{- define "vizshift.persistenceClaimName" -}}
{{- default (printf "%s-storage" (include "vizshift.fullname" .)) .Values.persistence.existingClaim -}}
{{- end -}}

import { useState, useEffect } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Skeleton } from "@/components/ui/skeleton";
import { Bell, Mail, MessageSquare, Save, AlertTriangle, CheckCircle, FileCheck, ShieldAlert } from "lucide-react";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import type { NotificationPreferences } from "@shared/schema";

export default function NotificationSettingsPage() {
  const { toast } = useToast();
  const [formData, setFormData] = useState({
    emailEnabled: true,
    emailAddress: "",
    notifyOnComplete: true,
    notifyOnFailed: true,
    notifyOnRiskAlert: true,
    notifyOnCertification: true,
    slackWebhook: "",
    slackEnabled: false,
  });

  const { data: preferences, isLoading } = useQuery<NotificationPreferences>({
    queryKey: ["/api/notification-preferences"],
  });

  // Sync form data with loaded preferences
  useEffect(() => {
    if (preferences) {
      setFormData({
        emailEnabled: preferences.emailEnabled === "true",
        emailAddress: preferences.emailAddress || "",
        notifyOnComplete: preferences.notifyOnComplete === "true",
        notifyOnFailed: preferences.notifyOnFailed === "true",
        notifyOnRiskAlert: preferences.notifyOnRiskAlert === "true",
        notifyOnCertification: preferences.notifyOnCertification === "true",
        slackWebhook: preferences.slackWebhook || "",
        slackEnabled: preferences.slackEnabled === "true",
      });
    }
  }, [preferences]);

  const saveMutation = useMutation({
    mutationFn: (data: Partial<NotificationPreferences>) => 
      apiRequest("POST", "/api/notification-preferences", data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/notification-preferences"] });
      toast({ title: "Notification preferences saved" });
    },
    onError: () => {
      toast({ title: "Failed to save preferences", variant: "destructive" });
    },
  });

  const handleSave = () => {
    saveMutation.mutate({
      emailEnabled: formData.emailEnabled ? "true" : "false",
      emailAddress: formData.emailAddress || undefined,
      notifyOnComplete: formData.notifyOnComplete ? "true" : "false",
      notifyOnFailed: formData.notifyOnFailed ? "true" : "false",
      notifyOnRiskAlert: formData.notifyOnRiskAlert ? "true" : "false",
      notifyOnCertification: formData.notifyOnCertification ? "true" : "false",
      slackWebhook: formData.slackWebhook || undefined,
      slackEnabled: formData.slackEnabled ? "true" : "false",
    });
  };

  if (isLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-8 w-64" />
        <div className="grid gap-4">
          {[...Array(3)].map((_, i) => (
            <Skeleton key={i} className="h-48" />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl md:text-3xl font-bold" data-testid="text-page-title">Notification Settings</h1>
        <p className="text-sm md:text-base text-muted-foreground">Configure how you receive alerts and updates</p>
      </div>

      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Mail className="h-5 w-5" />
              Email Notifications
            </CardTitle>
            <CardDescription>Configure email alert settings</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex items-center justify-between">
              <Label htmlFor="email-enabled">Enable Email Notifications</Label>
              <Switch
                id="email-enabled"
                checked={formData.emailEnabled}
                onCheckedChange={(checked) => setFormData({ ...formData, emailEnabled: checked })}
                data-testid="switch-email-enabled"
              />
            </div>
            {formData.emailEnabled && (
              <div className="space-y-2">
                <Label htmlFor="email-address">Email Address</Label>
                <Input
                  id="email-address"
                  type="email"
                  value={formData.emailAddress}
                  onChange={(e) => setFormData({ ...formData, emailAddress: e.target.value })}
                  placeholder="your.email@your-company.example"
                  data-testid="input-email"
                />
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <MessageSquare className="h-5 w-5" />
              Slack Integration
            </CardTitle>
            <CardDescription>Send notifications to Slack channels</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex items-center justify-between">
              <Label htmlFor="slack-enabled">Enable Slack Notifications</Label>
              <Switch
                id="slack-enabled"
                checked={formData.slackEnabled}
                onCheckedChange={(checked) => setFormData({ ...formData, slackEnabled: checked })}
                data-testid="switch-slack-enabled"
              />
            </div>
            {formData.slackEnabled && (
              <div className="space-y-2">
                <Label htmlFor="slack-webhook">Webhook URL</Label>
                <Input
                  id="slack-webhook"
                  type="url"
                  value={formData.slackWebhook}
                  onChange={(e) => setFormData({ ...formData, slackWebhook: e.target.value })}
                  placeholder="https://hooks.slack.com/services/..."
                  data-testid="input-slack-webhook"
                />
                <p className="text-xs text-muted-foreground">
                  Create an incoming webhook in your Slack workspace settings
                </p>
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="md:col-span-2">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Bell className="h-5 w-5" />
              Notification Events
            </CardTitle>
            <CardDescription>Choose which events trigger notifications</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid gap-4 md:grid-cols-2">
              <div className="flex items-center justify-between p-3 border rounded-lg">
                <div className="flex items-center gap-3">
                  <CheckCircle className="h-4 w-4 text-green-500" />
                  <div>
                    <p className="font-medium">Conversion Complete</p>
                    <p className="text-xs text-muted-foreground">When a dashboard conversion finishes</p>
                  </div>
                </div>
                <Switch
                  checked={formData.notifyOnComplete}
                  onCheckedChange={(checked) => setFormData({ ...formData, notifyOnComplete: checked })}
                  data-testid="switch-notify-complete"
                />
              </div>

              <div className="flex items-center justify-between p-3 border rounded-lg">
                <div className="flex items-center gap-3">
                  <AlertTriangle className="h-4 w-4 text-red-500" />
                  <div>
                    <p className="font-medium">Conversion Failed</p>
                    <p className="text-xs text-muted-foreground">When a conversion encounters an error</p>
                  </div>
                </div>
                <Switch
                  checked={formData.notifyOnFailed}
                  onCheckedChange={(checked) => setFormData({ ...formData, notifyOnFailed: checked })}
                  data-testid="switch-notify-failed"
                />
              </div>

              <div className="flex items-center justify-between p-3 border rounded-lg">
                <div className="flex items-center gap-3">
                  <ShieldAlert className="h-4 w-4 text-orange-500" />
                  <div>
                    <p className="font-medium">Risk Alerts</p>
                    <p className="text-xs text-muted-foreground">When risk scores change to critical/high</p>
                  </div>
                </div>
                <Switch
                  checked={formData.notifyOnRiskAlert}
                  onCheckedChange={(checked) => setFormData({ ...formData, notifyOnRiskAlert: checked })}
                  data-testid="switch-notify-risk"
                />
              </div>

              <div className="flex items-center justify-between p-3 border rounded-lg">
                <div className="flex items-center gap-3">
                  <FileCheck className="h-4 w-4 text-blue-500" />
                  <div>
                    <p className="font-medium">Certification Updates</p>
                    <p className="text-xs text-muted-foreground">When certifications need review/approval</p>
                  </div>
                </div>
                <Switch
                  checked={formData.notifyOnCertification}
                  onCheckedChange={(checked) => setFormData({ ...formData, notifyOnCertification: checked })}
                  data-testid="switch-notify-certification"
                />
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="flex justify-end">
        <Button onClick={handleSave} disabled={saveMutation.isPending} data-testid="button-save">
          <Save className="mr-2 h-4 w-4" />
          {saveMutation.isPending ? "Saving..." : "Save Preferences"}
        </Button>
      </div>
    </div>
  );
}

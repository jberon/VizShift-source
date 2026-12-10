import { UseFormReturn } from "react-hook-form";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import {
  Calendar,
  Bell,
  Trash2,
  Plus,
  Loader2,
  Settings,
} from "lucide-react";
import type { RegressionTest, TestSchedule } from "./types";
import type { ScheduleFormValues } from "./data";
import { frequencyOptions, formatDate } from "./data";

interface SchedulesTabProps {
  tests: RegressionTest[] | undefined;
  schedules: TestSchedule[] | undefined;
  schedulesLoading: boolean;
  isDemoMode: boolean;
  scheduleForm: UseFormReturn<ScheduleFormValues>;
  selectedTestForSchedule: string;
  setSelectedTestForSchedule: (value: string) => void;
  createSchedulePending: boolean;
  deleteSchedulePending: boolean;
  onScheduleSubmit: (data: ScheduleFormValues) => void;
  onToggleSchedule: (id: string, isActive: boolean) => void;
  onDeleteSchedule: (schedule: TestSchedule) => void;
  getTestName: (testId: string) => string;
}

export function SchedulesTab({
  tests,
  schedules,
  schedulesLoading,
  isDemoMode,
  scheduleForm,
  selectedTestForSchedule,
  setSelectedTestForSchedule,
  createSchedulePending,
  deleteSchedulePending,
  onScheduleSubmit,
  onToggleSchedule,
  onDeleteSchedule,
  getTestName,
}: SchedulesTabProps) {
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Settings className="h-5 w-5" />
            Create Schedule
          </CardTitle>
          <CardDescription>
            Schedule automated test runs with email notifications
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Form {...scheduleForm}>
            <form onSubmit={scheduleForm.handleSubmit(onScheduleSubmit)} className="space-y-4">
              <div className="grid gap-4 md:grid-cols-2">
                <FormField
                  control={scheduleForm.control}
                  name="name"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Schedule Name *</FormLabel>
                      <FormControl>
                        <Input
                          {...field}
                          placeholder="Daily Sales KPI Check"
                          data-testid="input-schedule-name"
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <div>
                  <FormLabel>Test *</FormLabel>
                  <Select
                    value={selectedTestForSchedule}
                    onValueChange={setSelectedTestForSchedule}
                  >
                    <SelectTrigger data-testid="select-schedule-test">
                      <SelectValue placeholder="Select a test" />
                    </SelectTrigger>
                    <SelectContent>
                      {tests?.map((test) => (
                        <SelectItem key={test.id} value={test.id}>
                          {test.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <FormField
                  control={scheduleForm.control}
                  name="frequency"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Frequency *</FormLabel>
                      <Select onValueChange={field.onChange} value={field.value}>
                        <FormControl>
                          <SelectTrigger data-testid="select-schedule-frequency">
                            <SelectValue placeholder="Select frequency" />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          {frequencyOptions.map((freq) => (
                            <SelectItem key={freq.value} value={freq.value}>
                              {freq.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={scheduleForm.control}
                  name="notificationEmail"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Notification Email</FormLabel>
                      <FormControl>
                        <Input
                          {...field}
                          type="email"
                          placeholder="alerts@company.com"
                          data-testid="input-notification-email"
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

              <Button
                type="submit"
                disabled={createSchedulePending}
                data-testid="button-create-schedule"
              >
                {createSchedulePending && (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                )}
                <Plus className="mr-2 h-4 w-4" />
                Create Schedule
              </Button>
            </form>
          </Form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Calendar className="h-5 w-5" />
            Scheduled Test Runs
          </CardTitle>
          <CardDescription>
            Manage scheduled automated test runs
          </CardDescription>
        </CardHeader>
        <CardContent>
          {schedulesLoading && !isDemoMode ? (
            <div className="space-y-2">
              {[1, 2].map((i) => (
                <Skeleton key={i} className="h-12 w-full" />
              ))}
            </div>
          ) : !schedules || schedules.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-8 text-center">
              <Calendar className="h-12 w-12 text-muted-foreground mb-4" />
              <p className="text-muted-foreground">No schedules created yet</p>
              <p className="text-sm text-muted-foreground">Create a schedule above</p>
            </div>
          ) : (
            <Table data-testid="table-schedules">
              <TableHeader>
                <TableRow>
                  <TableHead>Name</TableHead>
                  <TableHead>Test</TableHead>
                  <TableHead>Frequency</TableHead>
                  <TableHead>Next Run</TableHead>
                  <TableHead>
                    <Bell className="h-4 w-4" />
                  </TableHead>
                  <TableHead>Active</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {schedules.map((schedule) => (
                  <TableRow key={schedule.id} data-testid={`row-schedule-${schedule.id}`}>
                    <TableCell className="font-medium">{schedule.name}</TableCell>
                    <TableCell>{getTestName(schedule.testId)}</TableCell>
                    <TableCell>
                      <Badge variant="outline">
                        {frequencyOptions.find((f) => f.value === schedule.frequency)?.label ||
                          schedule.frequency}
                      </Badge>
                    </TableCell>
                    <TableCell>{formatDate(schedule.nextRunAt)}</TableCell>
                    <TableCell>
                      {schedule.notificationEmail ? (
                        <span className="text-sm text-muted-foreground">
                          {schedule.notificationEmail}
                        </span>
                      ) : (
                        "-"
                      )}
                    </TableCell>
                    <TableCell>
                      <Switch
                        checked={schedule.isActive}
                        onCheckedChange={(checked) => onToggleSchedule(schedule.id, checked)}
                        data-testid={`switch-active-${schedule.id}`}
                      />
                    </TableCell>
                    <TableCell className="text-right">
                      <Button
                        size="icon"
                        variant="ghost"
                        onClick={() => onDeleteSchedule(schedule)}
                        disabled={deleteSchedulePending}
                        data-testid={`button-delete-schedule-${schedule.id}`}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

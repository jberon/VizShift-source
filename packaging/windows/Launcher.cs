// Compiled with the stock Windows .NET Framework C# compiler. No PowerShell,
// command shell, installer, execution-policy change, or installed Node required.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Security.Principal;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

internal static class Launcher {
    static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 64 * 1024 * 1024 };
    static string root = AppDomain.CurrentDomain.BaseDirectory;
    static string app = Path.Combine(root, "app");
    static string workspace;
    static string workspaceId;
    static string instanceId;
    static string resultPath;
    static bool testing;
    static bool quitRequested;
    static bool started;
    static bool booting = true;
    static bool pauseBeforeServer;
    static bool established;
    static bool initializationValidated;
    static string importSource;
    static Dictionary<string, object> release;
    static Process child;
    static FileStream workspaceLock;
    static Mutex mutex;
    static EventWaitHandle quitEvent;
    static Form window;
    static Label label;
    static int exitCode;
    static readonly string url = "http://127.0.0.1:5000";

    [STAThread]
    static int Main(string[] args) {
        try {
            for (int i = 0; i < args.Length; i++) {
                if (args[i] == "--test-workspace" && i + 1 < args.Length) {
                    testing = true; workspace = Path.GetFullPath(args[++i]);
                } else if (args[i] == "--result" && i + 1 < args.Length) resultPath = Path.GetFullPath(args[++i]);
                else if (args[i] == "--test-import-source" && i + 1 < args.Length) importSource = Path.GetFullPath(args[++i]);
                else if (args[i] == "--test-pause-before-server") pauseBeforeServer = true;
                else if (args[i] == "--quit") quitRequested = true;
                else throw new Exception("Unknown launcher argument.");
            }
            if (importSource != null && !testing) throw new Exception("Noninteractive import requires --test-workspace. Normal imports require GUI consent.");
            if (pauseBeforeServer && !testing) throw new Exception("Startup interruption seam requires an explicit test workspace.");
            if (workspace == null) workspace = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "VizShift");
            RejectReparseAncestors(workspace);
            // Reject configuration in both extraction root and application folder.
            foreach (string folder in new string[] {root, app}) {
                if (Directory.GetFiles(folder, ".env", SearchOption.TopDirectoryOnly).Length != 0)
                    throw new Exception("Remove the stray .env from " + folder + ". Desktop mode must not load deployment configuration. Your workspace has not been changed.");
            }
            release = ReadObject(Path.Combine(app, "release.json"));
            string key = "Local\\VizShift-" + WindowsIdentity.GetCurrent().User.Value;
            bool created;
            mutex = new Mutex(true, key, out created);
            quitEvent = new EventWaitHandle(false, EventResetMode.AutoReset, key + "-quit");
            if (quitRequested) {
                if (!created) quitEvent.Set();
                else throw new Exception("No VizShift launcher is running for this user.");
                return 0;
            }
            if (!created) {
                workspaceId = ReadGuid(Path.Combine(workspace, "desktop-workspace-id"));
                instanceId = ReadGuid(Path.Combine(workspace, "desktop-instance-id"));
                var status = WaitReady(60);
                Verify(status);
                Evidence("reused", status);
                if (!testing) Open(url);
                return 0;
            }
            Application.EnableVisualStyles();
            window = new Form { Text = "VizShift", Width = 590, Height = 290, StartPosition = FormStartPosition.CenterScreen };
            label = new Label { Left = 20, Top = 20, Width = 535, Height = 115, Text = "Preparing your local workspace…" };
            window.Controls.Add(label);
            Button open = new Button { Text = "Open VizShift", Left = 20, Top = 150, Width = 130 };
            open.Click += delegate { if (started) Open(url); };
            Button backup = new Button { Text = "Backup / help", Left = 165, Top = 150, Width = 150 };
            backup.Click += delegate {
                MessageBox.Show(window, "Your data is in:\n" + workspace + "\n\nUse Settings → Backups for an application-consistent backup. Never copy or restore a live database. To carry over an old extracted folder, stop its server, retain the original, and have an administrator verify WAL consistency and stored file references before importing. This launcher never guesses or overwrites an existing workspace.", "Local data and backup");
                if (started) Open(url + "/settings");
            };
            Button quit = new Button { Text = "Quit app", Left = 330, Top = 150, Width = 130 };
            quit.Click += delegate { Stop(); };
            window.Controls.AddRange(new Control[] {open, backup, quit});
            window.FormClosing += delegate(object sender, FormClosingEventArgs e) {
                if (booting) { e.Cancel = true; return; }
                if (child != null && !child.HasExited) {
                    e.Cancel = true;
                    window.BeginInvoke(new Action(Stop));
                }
            };
            var timer = new System.Windows.Forms.Timer { Interval = 500 };
            timer.Tick += delegate {
                if (initializationValidated && File.Exists(Path.Combine(workspace, "vizshift.db"))) {
                    try { MarkEstablished(); }
                    catch (Exception e) { SetText("Unable to persist workspace initialization: " + e.Message + ". Quit safely; do not reset this workspace."); }
                }
                if (quitEvent.WaitOne(0)) Stop();
                if (started && child != null && child.HasExited) {
                    started = false;
                    SetText("VizShift stopped. You can close this window and relaunch.\nIf this was unexpected, inspect desktop-server.log in your workspace.");
                }
            };
            timer.Start();
            window.Shown += delegate {
                try { ChooseImport(); }
                catch (Exception e) {
                    booting = false; exitCode = 1;
                    Evidence("error", new Dictionary<string, object> {{"message", e.Message}});
                    SetText(e.Message);
                    if (testing) window.BeginInvoke(new Action(delegate { window.Close(); }));
                    return;
                }
                Thread worker = new Thread(delegate() {
                    try { Start(); booting = false; }
                    catch (Exception e) {
                        booting = false;
                        exitCode = 1; Evidence("error", new Dictionary<string, object> {{"message", e.Message}});
                        SetText("Unable to start VizShift:\n" + e.Message);
                        if (testing) window.BeginInvoke(new Action(delegate { window.Close(); }));
                    }
                });
                worker.IsBackground = true; worker.Start();
                if (testing) window.Hide();
            };
            Application.Run(window);
            return exitCode;
        } catch (Exception e) {
            Evidence("error", new Dictionary<string, object> {{"message", e.Message}});
            if (!testing) MessageBox.Show(e.Message, "VizShift could not start", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        } finally {
            if (workspaceLock != null) workspaceLock.Dispose();
            if (quitEvent != null) quitEvent.Dispose();
            if (mutex != null) mutex.Dispose();
        }
    }

    static void Start() {
        if (importSource != null) CarryOver(importSource);
        if (File.Exists(Path.Combine(workspace, ".env")))
            throw new Exception("Workspace .env requires manual configuration review. It was not loaded or overwritten.");
        RejectReparseTree(workspace);
        Directory.CreateDirectory(workspace);
        workspaceLock = new FileStream(Path.Combine(workspace, "desktop.lock"), FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None);
        string idPath = Path.Combine(workspace, "desktop-workspace-id");
        if (!File.Exists(idPath)) File.WriteAllText(idPath, Guid.NewGuid().ToString());
        workspaceId = ReadGuid(idPath);
        CheckInitialization();
        var occupied = TryStatus();
        if (occupied != null) {
            instanceId = ReadGuid(Path.Combine(workspace, "desktop-instance-id"));
            Verify(occupied);
            throw new Exception("A matching server exists without its owning launcher. Stop it using its original launcher before restarting; it has not been terminated.");
        }
        // Binding probe detects non-HTTP services too. The actual ready identity
        // check still handles the race between releasing this socket and Node bind.
        var probe = new System.Net.Sockets.TcpListener(IPAddress.Loopback, 5000);
        try { probe.Start(); } catch { throw new Exception("Port 5000 is in use by another program. Close that program yourself or restart Windows. VizShift will not kill it."); }
        finally { probe.Stop(); }
        instanceId = Guid.NewGuid().ToString();
        File.WriteAllText(Path.Combine(workspace, "desktop-instance-id"), instanceId);
        if (pauseBeforeServer) {
            // Deterministic real interruption after our durable metadata, before
            // any Node process/database exists. Harness kills only this Process.
            File.AppendAllText(Path.Combine(workspace, "desktop-server.log"), "Test startup paused before server spawn." + Environment.NewLine);
            Evidence("startup-paused", new Dictionary<string, object> {{"launcherPid", Process.GetCurrentProcess().Id}});
            Thread.Sleep(Timeout.Infinite);
        }
        var info = new ProcessStartInfo(Path.Combine(root, "runtime", "node.exe"), "dist/index.cjs");
        info.WorkingDirectory = app; info.UseShellExecute = false; info.CreateNoWindow = true;
        info.RedirectStandardOutput = true; info.RedirectStandardError = true; info.RedirectStandardInput = true;
        // Positive OS-only allowlist: no inherited DB/cloud/auth/AI/NODE_OPTIONS.
        info.EnvironmentVariables.Clear();
        foreach (string key in new string[] {"SystemRoot", "WINDIR", "TEMP", "TMP", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "ProgramData", "COMSPEC", "PATHEXT"}) {
            string value = Environment.GetEnvironmentVariable(key);
            if (value != null) info.EnvironmentVariables[key] = value;
        }
        info.EnvironmentVariables["PATH"] = Path.Combine(root, "runtime") + ";" + Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows), "System32");
        foreach (var pair in new Dictionary<string, string> {
            {"VIZSHIFT_DESKTOP","1"}, {"NODE_ENV","production"}, {"HOST","127.0.0.1"}, {"PORT","5000"},
            {"VIZSHIFT_DESKTOP_INSTANCE_ID",instanceId}, {"VIZSHIFT_DESKTOP_WORKSPACE_ID",workspaceId},
            {"VIZSHIFT_DATA_DIR",workspace}, {"SQLITE_DB_PATH",Path.Combine(workspace,"vizshift.db")},
            {"LOCAL_STORAGE_DIR",Path.Combine(workspace,"storage")}, {"DB_PROVIDER","sqlite"}, {"STORAGE_DRIVER","local"},
            {"WORKER_MODE","supervised"}, {"WORKER_COUNT","1"}
        }) info.EnvironmentVariables[pair.Key] = pair.Value;
        SetText("Starting the bundled server…\nPreparing database and local storage. First launch may take a minute.");
        child = new Process { StartInfo = info };
        object logLock = new object();
        DataReceivedEventHandler log = delegate(object sender, DataReceivedEventArgs e) {
            if (e.Data != null) lock (logLock) {
                try { File.AppendAllText(Path.Combine(workspace, "desktop-server.log"), e.Data + Environment.NewLine); } catch {}
            }
        };
        child.OutputDataReceived += log; child.ErrorDataReceived += log;
        child.Start(); child.BeginOutputReadLine(); child.BeginErrorReadLine();
        var ready = WaitReady(90); Verify(ready); MarkEstablished(); started = true;
        Evidence("ready", ready);
        SetText("VizShift is running locally at " + url + "\nData: " + workspace + "\nClosing this launcher stops the app. External connections are possible if configured in the app.");
        if (!testing) Open(url);
    }
    static void Stop() {
        if (booting) { SetText("Startup or offline import is still in progress. Please wait; no files will be restored into a running database."); return; }
        if (child == null || child.HasExited) { window.Close(); return; }
        SetText("Stopping VizShift safely…");
        // Private inherited stdin channel; never terminate a PID learned from HTTP
        // or a stale file. The desktop backend owns draining work and closing SQLite.
        try {
            child.StandardInput.WriteLine("vizshift-desktop-quit");
            child.StandardInput.Flush();
            if (!child.WaitForExit(15000)) {
                SetText("The server has not stopped yet. Wait for active conversions, then choose Quit again. No process was forcibly killed. Do not restore or move the database while it is running.");
                return;
            }
            child = null; window.Close();
        } catch (Exception e) { SetText("Could not stop safely: " + e.Message + ". Do not restore a running database."); }
    }
    static Dictionary<string, object> WaitReady(int seconds) {
        DateTime until = DateTime.UtcNow.AddSeconds(seconds);
        while (DateTime.UtcNow < until) {
            if (File.Exists(Path.Combine(workspace, "vizshift.db"))) MarkEstablished();
            if (child != null && child.HasExited) throw new Exception("Server exited with code " + child.ExitCode + ". See " + Path.Combine(workspace, "desktop-server.log") + ". No workspace was reset.");
            var status = TryStatus();
            if (status != null) { Verify(status); if (status.ContainsKey("ready") && Object.Equals(status["ready"], true)) return status; }
            Thread.Sleep(400);
        }
        throw new Exception("Startup timed out. Inspect desktop-server.log and confirm port 5000 is free. Use Quit app before retrying; no database was reset.");
    }
    static Dictionary<string, object> TryStatus() {
        try {
            var request = (HttpWebRequest)WebRequest.Create(url + "/api/desktop/status");
            request.Proxy = null; request.Timeout = 1500; request.ReadWriteTimeout = 1500;
            using (var response = request.GetResponse())
            using (var reader = new StreamReader(response.GetResponseStream())) {
                return Json.Deserialize<Dictionary<string, object>>(reader.ReadToEnd());
            }
        } catch (WebException) { return null; }
    }
    static void Verify(Dictionary<string, object> status) {
        foreach (var pair in new Dictionary<string, object> {
            {"app","vizshift"}, {"protocolVersion",1}, {"workspaceId",workspaceId},
            {"instanceId",instanceId}, {"version",release["version"]}, {"revision",release["revision"]}
        }) if (!status.ContainsKey(pair.Key) || !Object.Equals(status[pair.Key], pair.Value))
            throw new Exception("Port 5000 belongs to an unverified or different VizShift instance (" + pair.Key + "). It has not been stopped. Close its original launcher before trying again.");
        var paths = status["paths"] as Dictionary<string, object>;
        var privacy = status["privacy"] as Dictionary<string, object>;
        if (paths == null || privacy == null || !Object.Equals(privacy["localOnly"], true) ||
            !Object.Equals(privacy["externalConnectionsPossible"], true) ||
            !privacy.ContainsKey("aiConfigured") || !(privacy["aiConfigured"] is bool) ||
            !String.Equals(Path.GetFullPath((string)paths["data"]), workspace, StringComparison.OrdinalIgnoreCase) ||
            !String.Equals(Path.GetFullPath((string)paths["storage"]), Path.Combine(workspace, "storage"), StringComparison.OrdinalIgnoreCase) ||
            !String.Equals(Path.GetFullPath((string)paths["backups"]), Path.Combine(workspace, "backups"), StringComparison.OrdinalIgnoreCase))
            throw new Exception("The server reported unexpected workspace paths or privacy mode. Refusing to open it.");
    }
    static Dictionary<string, object> ReadObject(string path) { return Json.Deserialize<Dictionary<string, object>>(File.ReadAllText(path)); }
    static readonly object initializationLock = new object();
    static void CheckInitialization() {
        string marker = Path.Combine(workspace, "desktop-initialization.json");
        bool pending = false;
        if (File.Exists(marker)) {
            var saved = ReadObject(marker);
            if (!saved.ContainsKey("schemaVersion") || !Object.Equals(saved["schemaVersion"], 1) ||
                !saved.ContainsKey("workspaceId") || !Object.Equals(saved["workspaceId"], workspaceId) ||
                !saved.ContainsKey("state") ||
                (!Object.Equals(saved["state"], "initializing") && !Object.Equals(saved["state"], "established")))
                throw new Exception("Workspace initialization record is invalid. Ask IT to inspect it without resetting the workspace.");
            established = Object.Equals(saved["state"], "established");
            pending = !established;
        }
        bool hasDatabase = File.Exists(Path.Combine(workspace, "vizshift.db"));
        if (established && !hasDatabase)
            throw new Exception("The established workspace database vizshift.db is missing. Restore a verified offline backup; refusing to create an empty replacement.");
        if (!hasDatabase) {
            var allowed = new HashSet<string>(StringComparer.OrdinalIgnoreCase) {"desktop.lock", "desktop-workspace-id"};
            if (pending) {
                allowed.Add("desktop-initialization.json");
                allowed.Add("desktop-instance-id");
                allowed.Add("desktop-server.log");
            }
            foreach (string entry in Directory.GetFileSystemEntries(workspace)) {
                if (Directory.Exists(entry) || !allowed.Contains(Path.GetFileName(entry)))
                    throw new Exception("Workspace has real or unrecognized data but vizshift.db is missing. Ask IT to restore the original database; no empty replacement was created.");
            }
            if (File.Exists(Path.Combine(workspace, "desktop-instance-id"))) ReadGuid(Path.Combine(workspace, "desktop-instance-id"));
        }
        if (!File.Exists(marker)) WriteInitialization(hasDatabase ? "established" : "initializing");
        if (hasDatabase) MarkEstablished();
        initializationValidated = true;
    }
    static void WriteInitialization(string state) {
        lock (initializationLock) {
            File.WriteAllText(Path.Combine(workspace, "desktop-initialization.json"), Json.Serialize(
                new Dictionary<string, object> {{"schemaVersion", 1}, {"workspaceId", workspaceId}, {"state", state}}));
            established = state == "established";
        }
    }
    static void MarkEstablished() {
        lock (initializationLock) {
            if (!established && File.Exists(Path.Combine(workspace, "vizshift.db"))) WriteInitialization("established");
        }
    }
    static bool EmptyWorkspace() {
        return !Directory.Exists(workspace) || Directory.GetFileSystemEntries(workspace).Length == 0;
    }
    // Always runs on the STA GUI thread, before any server is launched.
    static void ChooseImport() {
        var candidates = new List<string>();
        foreach (string folder in new string[] {root.TrimEnd(Path.DirectorySeparatorChar), app}) {
            if (Directory.Exists(Path.Combine(folder, ".data")) || Directory.Exists(Path.Combine(folder, "data", "storage"))) candidates.Add(folder);
        }
        string older = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "QlikShift");
        if (!testing && Directory.Exists(older)) candidates.Add(older);
        if (importSource != null && !EmptyWorkspace()) throw new Exception("Offline import never overwrites an established workspace. Back up and use an empty destination.");
        if (!EmptyWorkspace()) {
            if (candidates.Count > 0) {
                // Preserved originals beside this package are expected after a
                // successful explicit import; never import them again on restart.
                string receipt = Path.Combine(workspace, "carry-over-manifest.json");
                if (candidates.Count == 1 && File.Exists(receipt)) {
                    var imported = ReadObject(receipt);
                    if (imported.ContainsKey("source") && imported.ContainsKey("originalPreserved") &&
                        Object.Equals(imported["originalPreserved"], true) &&
                        String.Equals(Path.GetFullPath((string)imported["source"]).TrimEnd(Path.DirectorySeparatorChar),
                            Path.GetFullPath(candidates[0]).TrimEnd(Path.DirectorySeparatorChar), StringComparison.OrdinalIgnoreCase)) return;
                }
                throw new Exception("Both existing desktop state and old extracted-folder data exist. Ask IT to resolve these two workspaces without merging or overwriting: " + workspace);
            }
            return;
        }
        if (testing) {
            if (importSource == null && candidates.Count > 0) throw new Exception("Old data detected; explicit offline import consent is required.");
            return;
        }
        if (candidates.Count > 1) throw new Exception("Multiple old data folders were detected. Ask IT to identify the authoritative stopped source; no automatic merge is safe.");
        string message = candidates.Count == 1
            ? "Existing data was detected in:\n" + candidates[0] + "\n\nCarry it over to your empty desktop workspace?"
            : "Do you have an older extracted VizShift folder to carry over?\n\nYes: select the old extracted folder.\nNo: create a new local workspace.\nCancel: exit without starting.";
        var choice = MessageBox.Show(window, message, "Choose your workspace", MessageBoxButtons.YesNoCancel, MessageBoxIcon.Question);
        if (choice == DialogResult.Cancel) throw new Exception("Startup cancelled. No workspace was created.");
        if (choice == DialogResult.No) {
            if (candidates.Count > 0) throw new Exception("Old data remains in this extracted folder. Move the untouched old installation aside and extract a clean package before creating a separate workspace.");
            return;
        }
        if (candidates.Count == 1) importSource = candidates[0];
        else using (var dialog = new FolderBrowserDialog()) {
            dialog.Description = "Select the OLD extracted folder containing .data/vizshift.db and data/storage (not its database file).";
            dialog.ShowNewFolderButton = false;
            if (dialog.ShowDialog(window) != DialogResult.OK) throw new Exception("Carry-over cancelled. No workspace was created.");
            importSource = dialog.SelectedPath;
        }
        var consent = MessageBox.Show(window,
            "STOP the old app and all its workers before continuing.\n\nSource: " + importSource + "\nDestination: " + workspace +
            "\n\nVizShift will verify deny-write locks, a checkpointed SQLite database, every copied file and object reference, and then publish into the empty destination. Originals remain unchanged. Absolute filesystem references, external encryption keys or incomplete WAL need IT review. Never delete WAL files to bypass this check.\n\nI have stopped the old server and consent to this offline copy.",
            "Confirm offline carry-over", MessageBoxButtons.OKCancel, MessageBoxIcon.Warning);
        if (consent != DialogResult.OK) throw new Exception("Carry-over cancelled. No data was copied.");
    }
    static void CarryOver(string source) {
        if (!EmptyWorkspace()) throw new Exception("Carry-over requires an empty destination; nothing was overwritten.");
        RejectReparseAncestors(source);
        string data = File.Exists(Path.Combine(source, "vizshift.db")) ? source : Path.Combine(source, ".data");
        string externalStorage = Path.Combine(source, "data", "storage");
        if (!File.Exists(Path.Combine(data, "vizshift.db"))) throw new Exception("The selected source has no .data/vizshift.db. Select its extracted installation folder, or ask IT to locate the original database.");
        if (File.Exists(Path.Combine(source, ".env"))) throw new Exception("The old installation contains .env configuration. Ask IT to verify its actual database/storage paths before importing. Configuration was not loaded or changed.");
        RejectReparseAncestors(data); RejectReparseAncestors(externalStorage);
        RejectReparseTree(data); RejectReparseTree(externalStorage);
        SetText("Verifying offline source and copying to a temporary sibling workspace…\nOriginals will remain untouched. Do not restart the old server.");
        var held = new List<FileStream>();
        try {
            // Windows sharing denial also fails if an existing SQLite writer has
            // the DB open. Keep every handle until the helper atomically publishes.
            foreach (string directory in new string[] {data, externalStorage}) {
                if (!Directory.Exists(directory)) continue;
                foreach (string file in Directory.GetFiles(directory, "*", SearchOption.AllDirectories)) {
                    try { held.Add(new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.Read)); }
                    catch (IOException) { throw new Exception("The old source is still open for writing: " + file + ". Stop its server, workers and sync tools, then retry. Nothing was overwritten."); }
                }
            }
            var info = new ProcessStartInfo(Path.Combine(root, "runtime", "node.exe"),
                "import-workspace.cjs " + QuoteArgument(source) + " " + QuoteArgument(workspace));
            info.WorkingDirectory = app; info.UseShellExecute = false; info.CreateNoWindow = true;
            info.RedirectStandardOutput = true; info.RedirectStandardError = true;
            CleanEnvironment(info);
            using (var helper = new Process { StartInfo = info }) {
                string error = "";
                helper.ErrorDataReceived += delegate(object sender, DataReceivedEventArgs e) { if (e.Data != null) error += e.Data + Environment.NewLine; };
                helper.Start(); helper.BeginErrorReadLine();
                string output = helper.StandardOutput.ReadToEnd();
                helper.WaitForExit();
                if (helper.ExitCode != 0) throw new Exception("Offline carry-over was blocked:\n" + error);
                var result = Json.Deserialize<Dictionary<string, object>>(output);
                if (!result.ContainsKey("imported") || !Object.Equals(result["imported"], true)) throw new Exception("Import did not return verified completion. Inspect the destination without changing the preserved source.");
            }
        } finally { foreach (var handle in held) handle.Dispose(); }
    }
    static string QuoteArgument(string value) {
        if (value.IndexOf('"') >= 0) throw new Exception("Quotes are unsupported in filesystem paths.");
        return "\"" + value.TrimEnd(Path.DirectorySeparatorChar) + "\"";
    }
    static void CleanEnvironment(ProcessStartInfo info) {
        info.EnvironmentVariables.Clear();
        foreach (string key in new string[] {"SystemRoot", "WINDIR", "TEMP", "TMP", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "ProgramData"}) {
            string value = Environment.GetEnvironmentVariable(key);
            if (value != null) info.EnvironmentVariables[key] = value;
        }
        info.EnvironmentVariables["PATH"] = Path.Combine(root, "runtime") + ";" + Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows), "System32");
    }
    static string ReadGuid(string path) { return Guid.Parse(File.ReadAllText(path).Trim()).ToString(); }
    static void RejectReparseAncestors(string path) {
        for (var dir = new DirectoryInfo(path); dir != null; dir = dir.Parent)
            if (dir.Exists && (dir.Attributes & FileAttributes.ReparsePoint) != 0)
                throw new Exception("Workspace reparse points/symlinks are unsupported: " + dir.FullName);
    }
    static void RejectReparseTree(string path) {
        if (!Directory.Exists(path)) return;
        foreach (string entry in Directory.GetFileSystemEntries(path)) {
            FileAttributes attrs = File.GetAttributes(entry);
            if ((attrs & FileAttributes.ReparsePoint) != 0)
                throw new Exception("Workspace contains a symlink/reparse point; offline review is required: " + entry);
            if ((attrs & FileAttributes.Directory) != 0) RejectReparseTree(entry);
        }
    }
    static void Open(string address) { Process.Start(new ProcessStartInfo(address) { UseShellExecute = true }); }
    static void SetText(string text) {
        if (window != null && !window.IsDisposed) window.BeginInvoke(new Action(delegate { label.Text = text; }));
    }
    static void Evidence(string state, Dictionary<string, object> status) {
        int serverPid = 0;
        if (child != null) {
            try { serverPid = child.Id; } catch (InvalidOperationException) {}
        }
        if (testing && resultPath != null) File.WriteAllText(resultPath, Json.Serialize(new Dictionary<string, object> {
            {"state",state}, {"status",status}, {"serverPid", serverPid}
        }));
    }
}
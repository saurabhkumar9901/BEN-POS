using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

namespace BenposS3Uploader
{
    internal sealed class MainForm : Form
    {
        private const string DefaultRegion = "ap-southeast-2";
        private static readonly JavaScriptSerializer Serializer = new JavaScriptSerializer();

        private readonly TextBox txtSource = new TextBox();
        private readonly TextBox txtBucket = new TextBox();
        private readonly TextBox txtPrefix = new TextBox();
        private readonly TextBox txtAccessKey = new TextBox();
        private readonly TextBox txtSecret = new TextBox();
        private readonly TextBox txtSessionToken = new TextBox();
        private readonly TextBox txtRegion = new TextBox();
        private readonly Button btnBrowse = new Button();
        private readonly Button btnStart = new Button();
        private readonly ProgressBar progressBar = new ProgressBar();
        private readonly Label lblStatus = new Label();
        private readonly Label lblSummary = new Label();
        private readonly ListView listFiles = new ListView();
        private readonly System.Windows.Forms.Timer uiTimer = new System.Windows.Forms.Timer();
        private readonly Dictionary<string, ListViewItem> fileItems = new Dictionary<string, ListViewItem>();
        private readonly List<byte> progressBytes = new List<byte>();
        private readonly StringBuilder outputBuffer = new StringBuilder();
        private readonly StringBuilder errorBuffer = new StringBuilder();
        private readonly object outputLock = new object();

        private readonly TabControl tabs = new TabControl();
        private readonly TabPage uploadPage = new TabPage("Upload");
        private readonly TabPage automationPage = new TabPage("Automation");
        private readonly Label lblAutoSummary = new Label();
        private readonly CheckBox chkTaskEnabled = new CheckBox();
        private readonly CheckBox chkRunOnce = new CheckBox();
        private readonly DateTimePicker dtpRunAt = new DateTimePicker();
        private readonly CheckBox chkRunAtLogon = new CheckBox();
        private readonly Button btnSaveSchedule = new Button();
        private readonly Button btnRunNow = new Button();
        private readonly Button btnRemoveSchedule = new Button();
        private readonly TextBox txtAutomationStatus = new TextBox();

        private Process uploadProcess;
        private long progressOffset;
        private bool running;
        private bool sawDone;
        private bool runNowInProgress;
        private string currentKey;
        private int currentFileNumber;
        private int totalFiles;
        private string tempScriptPath;
        private string tempProgressPath;

        public MainForm()
        {
            Text = "BenPOS S3 Uploader";
            ClientSize = new Size(800, 660);
            MinimumSize = new Size(720, 540);
            StartPosition = FormStartPosition.CenterScreen;
            Font = new Font("Segoe UI", 9F);
            AllowDrop = true;

            BuildLayout();
            LoadSettings();

            DragEnter += HandleDragEnter;
            DragDrop += HandleDragDrop;
            FormClosing += HandleFormClosing;

            uiTimer.Interval = 200;
            uiTimer.Tick += HandleTimerTick;
        }

        private void BuildLayout()
        {
            tabs.Dock = DockStyle.Fill;
            uploadPage.Padding = new Padding(3);
            automationPage.Padding = new Padding(3);

            TableLayoutPanel root = new TableLayoutPanel();
            root.Dock = DockStyle.Fill;
            root.Padding = new Padding(12);
            root.ColumnCount = 1;
            root.RowCount = 5;
            root.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100F));
            root.RowStyles.Add(new RowStyle(SizeType.AutoSize));
            root.RowStyles.Add(new RowStyle(SizeType.AutoSize));
            root.RowStyles.Add(new RowStyle(SizeType.AutoSize));
            root.RowStyles.Add(new RowStyle(SizeType.Percent, 100F));
            root.RowStyles.Add(new RowStyle(SizeType.AutoSize));

            TableLayoutPanel fields = new TableLayoutPanel();
            fields.Dock = DockStyle.Top;
            fields.AutoSize = true;
            fields.ColumnCount = 3;
            fields.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
            fields.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100F));
            fields.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));

            fields.Controls.Add(MakeLabel("Source folder:"), 0, 0);
            txtSource.Dock = DockStyle.Fill;
            txtSource.Margin = new Padding(3, 3, 3, 6);
            txtSource.AllowDrop = true;
            txtSource.DragEnter += HandleDragEnter;
            txtSource.DragDrop += HandleDragDrop;
            fields.Controls.Add(txtSource, 1, 0);
            btnBrowse.Text = "Browse...";
            btnBrowse.AutoSize = true;
            btnBrowse.MinimumSize = new Size(90, 27);
            btnBrowse.Click += HandleBrowseClick;
            fields.Controls.Add(btnBrowse, 2, 0);

            fields.Controls.Add(MakeLabel("Bucket:"), 0, 1);
            txtBucket.Dock = DockStyle.Fill;
            txtBucket.Margin = new Padding(3, 3, 3, 6);
            fields.Controls.Add(txtBucket, 1, 1);
            fields.SetColumnSpan(txtBucket, 2);

            fields.Controls.Add(MakeLabel("Folder name in S3:"), 0, 2);
            txtPrefix.Dock = DockStyle.Fill;
            txtPrefix.Margin = new Padding(3, 3, 3, 0);
            fields.Controls.Add(txtPrefix, 1, 2);
            fields.SetColumnSpan(txtPrefix, 2);
            root.Controls.Add(fields, 0, 0);

            GroupBox credentials = new GroupBox();
            credentials.Text = "AWS credentials (optional - leave Access key and Secret blank to use the default AWS CLI profile)";
            credentials.Dock = DockStyle.Top;
            credentials.Height = 98;
            credentials.Margin = new Padding(3, 8, 3, 8);

            TableLayoutPanel creds = new TableLayoutPanel();
            creds.Dock = DockStyle.Fill;
            creds.ColumnCount = 4;
            creds.RowCount = 2;
            creds.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
            creds.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 50F));
            creds.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
            creds.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 50F));
            creds.RowStyles.Add(new RowStyle(SizeType.AutoSize));
            creds.RowStyles.Add(new RowStyle(SizeType.AutoSize));

            creds.Controls.Add(MakeLabel("Access key ID:"), 0, 0);
            txtAccessKey.Dock = DockStyle.Fill;
            txtAccessKey.Margin = new Padding(3, 3, 10, 6);
            creds.Controls.Add(txtAccessKey, 1, 0);
            creds.Controls.Add(MakeLabel("Region:"), 2, 0);
            txtRegion.Dock = DockStyle.Fill;
            txtRegion.Margin = new Padding(3, 3, 3, 6);
            creds.Controls.Add(txtRegion, 3, 0);

            creds.Controls.Add(MakeLabel("Secret access key:"), 0, 1);
            txtSecret.Dock = DockStyle.Fill;
            txtSecret.UseSystemPasswordChar = true;
            txtSecret.Margin = new Padding(3, 3, 10, 0);
            creds.Controls.Add(txtSecret, 1, 1);
            creds.Controls.Add(MakeLabel("Session token:"), 2, 1);
            txtSessionToken.Dock = DockStyle.Fill;
            txtSessionToken.UseSystemPasswordChar = true;
            txtSessionToken.Margin = new Padding(3, 3, 3, 0);
            creds.Controls.Add(txtSessionToken, 3, 1);

            credentials.Controls.Add(creds);
            root.Controls.Add(credentials, 0, 1);

            TableLayoutPanel actions = new TableLayoutPanel();
            actions.Dock = DockStyle.Top;
            actions.AutoSize = true;
            actions.ColumnCount = 2;
            actions.RowCount = 2;
            actions.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
            actions.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100F));
            actions.RowStyles.Add(new RowStyle(SizeType.AutoSize));
            actions.RowStyles.Add(new RowStyle(SizeType.AutoSize));

            btnStart.Text = "Start Upload";
            btnStart.AutoSize = false;
            btnStart.Size = new Size(110, 34);
            btnStart.Margin = new Padding(3, 3, 9, 3);
            btnStart.Click += HandleStartClick;
            actions.Controls.Add(btnStart, 0, 0);
            actions.SetRowSpan(btnStart, 2);

            progressBar.Dock = DockStyle.Fill;
            progressBar.Minimum = 0;
            progressBar.Maximum = 100;
            progressBar.Style = ProgressBarStyle.Continuous;
            progressBar.Margin = new Padding(3, 5, 3, 5);
            actions.Controls.Add(progressBar, 1, 0);

            lblStatus.AutoEllipsis = true;
            lblStatus.Dock = DockStyle.Fill;
            lblStatus.AutoSize = false;
            lblStatus.Height = 20;
            lblStatus.Text = "Ready.";
            lblStatus.TextAlign = ContentAlignment.MiddleLeft;
            lblStatus.Margin = new Padding(3, 0, 3, 6);
            actions.Controls.Add(lblStatus, 1, 1);
            root.Controls.Add(actions, 0, 2);

            listFiles.Dock = DockStyle.Fill;
            listFiles.View = View.Details;
            listFiles.FullRowSelect = true;
            listFiles.GridLines = true;
            listFiles.HideSelection = false;
            listFiles.MultiSelect = false;
            listFiles.Columns.Add("File", 330);
            listFiles.Columns.Add("Size", 85, HorizontalAlignment.Right);
            listFiles.Columns.Add("Status", 95);
            listFiles.Columns.Add("Detail", 240);
            listFiles.Margin = new Padding(3, 9, 3, 6);
            root.Controls.Add(listFiles, 0, 3);

            lblSummary.AutoSize = false;
            lblSummary.Dock = DockStyle.Fill;
            lblSummary.Height = 24;
            lblSummary.MinimumSize = new Size(0, 24);
            lblSummary.Text = "Ready.";
            lblSummary.TextAlign = ContentAlignment.MiddleLeft;
            root.Controls.Add(lblSummary, 0, 4);

            uploadPage.Controls.Add(root);
            BuildAutomationTab();
            tabs.TabPages.Add(uploadPage);
            tabs.TabPages.Add(automationPage);
            tabs.SelectedIndexChanged += HandleTabChanged;
            Controls.Add(tabs);
        }

        private void BuildAutomationTab()
        {
            TableLayoutPanel autoRoot = new TableLayoutPanel();
            autoRoot.Dock = DockStyle.Fill;
            autoRoot.Padding = new Padding(12);
            autoRoot.ColumnCount = 1;
            autoRoot.RowCount = 4;
            autoRoot.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100F));
            autoRoot.RowStyles.Add(new RowStyle(SizeType.AutoSize));
            autoRoot.RowStyles.Add(new RowStyle(SizeType.AutoSize));
            autoRoot.RowStyles.Add(new RowStyle(SizeType.AutoSize));
            autoRoot.RowStyles.Add(new RowStyle(SizeType.Percent, 100F));

            lblAutoSummary.AutoSize = true;
            lblAutoSummary.Margin = new Padding(3, 3, 3, 10);
            lblAutoSummary.Text = "Uses the settings saved on the Upload tab.";
            autoRoot.Controls.Add(lblAutoSummary, 0, 0);

            GroupBox scheduleGroup = new GroupBox();
            scheduleGroup.Text = "Schedule";
            scheduleGroup.Dock = DockStyle.Top;
            scheduleGroup.Height = 200;
            scheduleGroup.Margin = new Padding(3, 0, 3, 8);

            TableLayoutPanel sched = new TableLayoutPanel();
            sched.Dock = DockStyle.Fill;
            sched.ColumnCount = 2;
            sched.RowCount = 5;
            sched.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
            sched.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100F));
            for (int i = 0; i < 5; i++)
            {
                sched.RowStyles.Add(new RowStyle(SizeType.AutoSize));
            }

            chkRunOnce.Text = "Run once at a specific date and time";
            chkRunOnce.AutoSize = true;
            chkRunOnce.Margin = new Padding(3, 3, 3, 3);
            chkRunOnce.CheckedChanged += delegate { dtpRunAt.Enabled = chkRunOnce.Checked; };
            sched.Controls.Add(chkRunOnce, 0, 0);
            sched.SetColumnSpan(chkRunOnce, 2);

            dtpRunAt.Format = DateTimePickerFormat.Custom;
            dtpRunAt.CustomFormat = "yyyy-MM-dd HH:mm";
            dtpRunAt.Width = 180;
            dtpRunAt.Enabled = false;
            dtpRunAt.Value = DateTime.Now.AddMinutes(30);
            dtpRunAt.Margin = new Padding(21, 3, 3, 6);
            sched.Controls.Add(dtpRunAt, 0, 1);
            sched.SetColumnSpan(dtpRunAt, 2);

            chkRunAtLogon.Text = "Run at Windows logon (startup)";
            chkRunAtLogon.AutoSize = true;
            chkRunAtLogon.Margin = new Padding(3, 3, 3, 3);
            sched.Controls.Add(chkRunAtLogon, 0, 2);
            sched.SetColumnSpan(chkRunAtLogon, 2);

            chkTaskEnabled.Text = "Scheduled task enabled";
            chkTaskEnabled.AutoSize = true;
            chkTaskEnabled.Checked = true;
            chkTaskEnabled.Margin = new Padding(3, 3, 3, 3);
            sched.Controls.Add(chkTaskEnabled, 0, 3);
            sched.SetColumnSpan(chkTaskEnabled, 2);

            Label note = new Label();
            note.AutoSize = true;
            note.ForeColor = SystemColors.GrayText;
            note.Margin = new Padding(3, 8, 3, 3);
            note.Text = "Runs only while you are logged on. Missed runs start as soon as possible. Scheduled runs use the saved Upload tab settings and write a log file.";
            sched.Controls.Add(note, 0, 4);
            sched.SetColumnSpan(note, 2);

            scheduleGroup.Controls.Add(sched);
            autoRoot.Controls.Add(scheduleGroup, 0, 1);

            FlowLayoutPanel autoButtons = new FlowLayoutPanel();
            autoButtons.Dock = DockStyle.Top;
            autoButtons.AutoSize = true;
            autoButtons.WrapContents = false;

            btnSaveSchedule.Text = "Save Schedule";
            btnSaveSchedule.AutoSize = false;
            btnSaveSchedule.Size = new Size(120, 30);
            btnSaveSchedule.Click += HandleSaveScheduleClick;
            autoButtons.Controls.Add(btnSaveSchedule);

            btnRunNow.Text = "Run Now";
            btnRunNow.AutoSize = false;
            btnRunNow.Size = new Size(90, 30);
            btnRunNow.Click += HandleRunNowClick;
            autoButtons.Controls.Add(btnRunNow);

            btnRemoveSchedule.Text = "Remove Schedule";
            btnRemoveSchedule.AutoSize = false;
            btnRemoveSchedule.Size = new Size(130, 30);
            btnRemoveSchedule.Click += HandleRemoveScheduleClick;
            autoButtons.Controls.Add(btnRemoveSchedule);
            autoRoot.Controls.Add(autoButtons, 0, 2);

            GroupBox statusGroup = new GroupBox();
            statusGroup.Text = "Status";
            statusGroup.Dock = DockStyle.Fill;
            statusGroup.Margin = new Padding(3, 8, 3, 3);

            txtAutomationStatus.Dock = DockStyle.Fill;
            txtAutomationStatus.Multiline = true;
            txtAutomationStatus.ReadOnly = true;
            txtAutomationStatus.ScrollBars = ScrollBars.Vertical;
            txtAutomationStatus.BorderStyle = BorderStyle.None;
            txtAutomationStatus.BackColor = SystemColors.Control;
            txtAutomationStatus.Text = "No scheduled task registered.";
            statusGroup.Controls.Add(txtAutomationStatus);
            autoRoot.Controls.Add(statusGroup, 0, 3);

            automationPage.Controls.Add(autoRoot);
        }

        private static Label MakeLabel(string text)
        {
            Label label = new Label();
            label.Text = text;
            label.AutoSize = true;
            label.Anchor = AnchorStyles.Left;
            label.Margin = new Padding(3, 6, 6, 3);
            return label;
        }

        private void LoadSettings()
        {
            UploadSettings settings = SettingsStore.LoadSettings();
            txtSource.Text = settings.Source ?? "";
            txtBucket.Text = settings.Bucket ?? "";
            txtPrefix.Text = settings.Prefix ?? "";
            txtAccessKey.Text = settings.AccessKey ?? "";
            txtSecret.Text = settings.SecretKey ?? "";
            txtSessionToken.Text = settings.SessionToken ?? "";
            txtRegion.Text = string.IsNullOrWhiteSpace(settings.Region) ? DefaultRegion : settings.Region;
        }

        private UploadSettings BuildSettingsFromUi()
        {
            UploadSettings settings = new UploadSettings();
            settings.Source = txtSource.Text.Trim();
            settings.Bucket = txtBucket.Text.Trim();
            settings.Prefix = txtPrefix.Text.Trim();
            settings.AccessKey = txtAccessKey.Text.Trim();
            settings.SecretKey = txtSecret.Text.Trim();
            settings.SessionToken = txtSessionToken.Text.Trim();
            settings.Region = txtRegion.Text.Trim();
            return settings;
        }

        private void SaveSettings()
        {
            SettingsStore.SaveSettings(BuildSettingsFromUi());
        }

        private void HandleBrowseClick(object sender, EventArgs e)
        {
            using (FolderBrowserDialog dialog = new FolderBrowserDialog())
            {
                dialog.Description = "Select the source folder to upload";
                dialog.ShowNewFolderButton = false;
                if (!string.IsNullOrWhiteSpace(txtSource.Text) && Directory.Exists(txtSource.Text.Trim()))
                {
                    dialog.SelectedPath = txtSource.Text.Trim();
                }
                if (dialog.ShowDialog(this) == DialogResult.OK)
                {
                    txtSource.Text = dialog.SelectedPath;
                }
            }
        }

        private void HandleDragEnter(object sender, DragEventArgs e)
        {
            if (e.Data != null && e.Data.GetDataPresent(DataFormats.FileDrop))
            {
                string[] paths = e.Data.GetData(DataFormats.FileDrop) as string[];
                if (paths != null && paths.Length > 0 && Directory.Exists(paths[0]))
                {
                    e.Effect = DragDropEffects.Copy;
                    return;
                }
            }
            e.Effect = DragDropEffects.None;
        }

        private void HandleDragDrop(object sender, DragEventArgs e)
        {
            if (running || e.Data == null || !e.Data.GetDataPresent(DataFormats.FileDrop))
            {
                return;
            }
            string[] paths = e.Data.GetData(DataFormats.FileDrop) as string[];
            if (paths != null && paths.Length > 0 && Directory.Exists(paths[0]))
            {
                txtSource.Text = paths[0];
            }
        }

        private void HandleStartClick(object sender, EventArgs e)
        {
            if (running)
            {
                return;
            }
            if (runNowInProgress)
            {
                ShowValidation("A scheduled run is currently in progress. Please wait for it to finish.");
                return;
            }

            UploadSettings settings = BuildSettingsFromUi();
            string validationError = UploadSupport.ValidateSettings(settings);
            if (validationError != null)
            {
                ShowValidation(validationError);
                return;
            }

            SaveSettings();
            ResetRunUi();

            try
            {
                tempScriptPath = UploadSupport.ExtractScriptToTemp();
                tempProgressPath = Path.Combine(
                    Path.GetTempPath(),
                    "benpos-s3-uploader-" + Guid.NewGuid().ToString("N") + ".jsonl");

                ProcessStartInfo startInfo = new ProcessStartInfo();
                startInfo.FileName = "powershell.exe";
                startInfo.Arguments = UploadSupport.BuildPowerShellArguments(
                    tempScriptPath, settings.Source, settings.Bucket, settings.Prefix, tempProgressPath);
                startInfo.UseShellExecute = false;
                startInfo.CreateNoWindow = true;
                startInfo.RedirectStandardOutput = true;
                startInfo.RedirectStandardError = true;
                UploadSupport.ConfigureEnvironment(startInfo, settings);

                outputBuffer.Length = 0;
                errorBuffer.Length = 0;

                uploadProcess = new Process();
                uploadProcess.StartInfo = startInfo;
                uploadProcess.OutputDataReceived += delegate(object s, DataReceivedEventArgs args)
                {
                    if (args.Data != null)
                    {
                        lock (outputLock)
                        {
                            outputBuffer.AppendLine(args.Data);
                        }
                    }
                };
                uploadProcess.ErrorDataReceived += delegate(object s, DataReceivedEventArgs args)
                {
                    if (args.Data != null)
                    {
                        lock (outputLock)
                        {
                            errorBuffer.AppendLine(args.Data);
                        }
                    }
                };
                uploadProcess.Start();
                uploadProcess.BeginOutputReadLine();
                uploadProcess.BeginErrorReadLine();

                running = true;
                SetInputsEnabled(false);
                lblStatus.Text = "Starting upload...";
                lblSummary.Text = "Scanning files...";
                uiTimer.Start();
            }
            catch (Exception ex)
            {
                running = false;
                if (uploadProcess != null)
                {
                    try { uploadProcess.Dispose(); } catch { }
                    uploadProcess = null;
                }
                CleanupTempFiles();
                SetInputsEnabled(true);
                MessageBox.Show(
                    this,
                    "Could not start the upload:\n\n" + ex.Message,
                    "Upload failed",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error);
            }
        }

        private void HandleTabChanged(object sender, EventArgs e)
        {
            if (tabs.SelectedTab == automationPage)
            {
                RefreshAutomationTab();
            }
        }

        private void RefreshAutomationTab()
        {
            UploadSettings current = BuildSettingsFromUi();
            string folderDisplay = current.Prefix.Length > 0 ? current.Prefix : "(bucket root)";
            lblAutoSummary.Text = "Uses the settings saved on the Upload tab (Save Schedule saves them too):\r\n"
                + "Source: " + (current.Source.Length > 0 ? current.Source : "(not set)") + "\r\n"
                + "Bucket: " + (current.Bucket.Length > 0 ? current.Bucket : "(not set)") + "\r\n"
                + "Folder name in S3: " + folderDisplay;

            ScheduledTaskInfo info = TaskSchedulerService.Query();
            if (info.Exists)
            {
                chkTaskEnabled.Checked = info.Enabled;
                chkRunOnce.Checked = info.RunOnceAt.HasValue;
                if (info.RunOnceAt.HasValue)
                {
                    dtpRunAt.Value = info.RunOnceAt.Value;
                }
                dtpRunAt.Enabled = chkRunOnce.Checked;
                chkRunAtLogon.Checked = info.RunAtLogon;
            }

            StringBuilder status = new StringBuilder();
            if (info.Exists)
            {
                status.AppendLine("Task: " + (info.Enabled ? "Enabled" : "Disabled")
                    + " (" + TaskSchedulerService.TaskName + ")");
                List<string> triggerDescriptions = new List<string>();
                if (info.RunOnceAt.HasValue)
                {
                    triggerDescriptions.Add("Once at "
                        + info.RunOnceAt.Value.ToString("yyyy-MM-dd HH:mm", CultureInfo.InvariantCulture));
                }
                if (info.RunAtLogon)
                {
                    triggerDescriptions.Add("At Windows logon");
                }
                status.AppendLine("Triggers: "
                    + (triggerDescriptions.Count > 0
                        ? string.Join(", ", triggerDescriptions.ToArray())
                        : "(none)"));
                if (!string.IsNullOrEmpty(info.NextRunText))
                {
                    status.AppendLine("Next run: " + info.NextRunText);
                }
                string lastResultText = info.LastResult.HasValue
                    ? info.LastResult.Value.ToString(CultureInfo.InvariantCulture)
                    : "(not available)";
                if (info.LastResult.HasValue && info.LastResult.Value == 0)
                {
                    lastResultText += " (success)";
                }
                else if (info.LastResult.HasValue && info.LastResult.Value == 267011)
                {
                    lastResultText += " (never run)";
                }
                status.AppendLine("Task Scheduler last result: " + lastResultText);
            }
            else
            {
                status.AppendLine("Task: Not registered");
            }

            LastRunStatus lastRun = SettingsStore.LoadLastRun();
            status.AppendLine();
            if (lastRun != null)
            {
                status.AppendLine("Last scheduled run: " + (lastRun.Timestamp ?? ""));
                status.AppendLine("Result: uploaded " + lastRun.Uploaded
                    + ", skipped " + lastRun.Skipped
                    + ", failed " + lastRun.Failed
                    + " (exit code " + lastRun.ExitCode + ")");
                if (!string.IsNullOrEmpty(lastRun.Message))
                {
                    status.AppendLine("Message: " + lastRun.Message);
                }
                if (!string.IsNullOrEmpty(lastRun.LogPath))
                {
                    status.AppendLine("Log: " + lastRun.LogPath);
                }
            }
            else
            {
                status.AppendLine("Last scheduled run: none");
            }
            if (runNowInProgress)
            {
                status.AppendLine();
                status.AppendLine("Run Now is in progress...");
            }
            txtAutomationStatus.Text = status.ToString();
        }

        private void HandleSaveScheduleClick(object sender, EventArgs e)
        {
            UploadSettings settings = BuildSettingsFromUi();
            string validationError = UploadSupport.ValidateSettings(settings);
            if (validationError != null)
            {
                ShowValidation(validationError);
                return;
            }

            bool runOnce = chkRunOnce.Checked;
            bool runAtLogon = chkRunAtLogon.Checked;
            if (!runOnce && !runAtLogon)
            {
                ShowValidation("Select at least one trigger: a specific date and time, Windows logon, or both.");
                return;
            }
            if (runOnce && dtpRunAt.Value <= DateTime.Now)
            {
                ShowValidation("Choose a date and time in the future.");
                return;
            }

            SettingsStore.SaveSettings(settings);
            try
            {
                TaskSchedulerService.SaveSchedule(
                    Application.ExecutablePath,
                    runOnce,
                    dtpRunAt.Value,
                    runAtLogon,
                    chkTaskEnabled.Checked);
                RefreshAutomationTab();
            }
            catch (Exception ex)
            {
                MessageBox.Show(
                    this,
                    "Could not save the schedule:\n\n" + ex.Message,
                    "Schedule",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error);
            }
        }

        private void HandleRemoveScheduleClick(object sender, EventArgs e)
        {
            ScheduledTaskInfo info = TaskSchedulerService.Query();
            if (!info.Exists)
            {
                chkRunOnce.Checked = false;
                chkRunAtLogon.Checked = false;
                chkTaskEnabled.Checked = true;
                dtpRunAt.Enabled = false;
                RefreshAutomationTab();
                return;
            }

            DialogResult confirm = MessageBox.Show(
                this,
                "Remove the scheduled upload task from Windows Task Scheduler?\r\n\r\n"
                    + "Saved upload settings will be kept.",
                "Remove Schedule",
                MessageBoxButtons.YesNo,
                MessageBoxIcon.Question,
                MessageBoxDefaultButton.Button2);
            if (confirm != DialogResult.Yes)
            {
                return;
            }

            try
            {
                TaskSchedulerService.Remove();
                chkRunOnce.Checked = false;
                chkRunAtLogon.Checked = false;
                chkTaskEnabled.Checked = true;
                dtpRunAt.Enabled = false;
                RefreshAutomationTab();
            }
            catch (Exception ex)
            {
                MessageBox.Show(
                    this,
                    "Could not remove the schedule:\n\n" + ex.Message,
                    "Schedule",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error);
            }
        }

        private void HandleRunNowClick(object sender, EventArgs e)
        {
            if (runNowInProgress)
            {
                return;
            }
            if (running)
            {
                ShowValidation("Please wait for the current upload to finish.");
                return;
            }

            UploadSettings settings = BuildSettingsFromUi();
            string validationError = UploadSupport.ValidateSettings(settings);
            if (validationError != null)
            {
                ShowValidation(validationError);
                return;
            }

            SettingsStore.SaveSettings(settings);
            runNowInProgress = true;
            btnRunNow.Enabled = false;
            try
            {
                ProcessStartInfo startInfo = new ProcessStartInfo();
                startInfo.FileName = Application.ExecutablePath;
                startInfo.Arguments = "--run-scheduled";
                startInfo.UseShellExecute = false;
                startInfo.CreateNoWindow = true;
                Process runner = Process.Start(startInfo);
                if (runner == null)
                {
                    throw new InvalidOperationException("Could not start the upload process.");
                }
                ThreadPool.QueueUserWorkItem(delegate(object state)
                {
                    try { runner.WaitForExit(); } catch { }
                    try { runner.Dispose(); } catch { }
                    try
                    {
                        BeginInvoke((MethodInvoker)delegate
                        {
                            runNowInProgress = false;
                            btnRunNow.Enabled = true;
                            RefreshAutomationTab();
                        });
                    }
                    catch
                    {
                    }
                });
                RefreshAutomationTab();
            }
            catch (Exception ex)
            {
                runNowInProgress = false;
                btnRunNow.Enabled = true;
                RefreshAutomationTab();
                MessageBox.Show(
                    this,
                    "Could not start the scheduled run:\n\n" + ex.Message,
                    "Run Now",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error);
            }
        }

        private void ShowValidation(string message)
        {
            MessageBox.Show(this, message, "BenPOS S3 Uploader", MessageBoxButtons.OK, MessageBoxIcon.Information);
        }

        private void ResetRunUi()
        {
            sawDone = false;
            progressOffset = 0;
            progressBytes.Clear();
            fileItems.Clear();
            listFiles.Items.Clear();
            progressBar.Value = 0;
            lblStatus.Text = "Ready.";
            lblSummary.Text = "Ready.";
            currentKey = null;
            currentFileNumber = 0;
            totalFiles = 0;
        }

        private void SetInputsEnabled(bool enabled)
        {
            txtSource.Enabled = enabled;
            txtBucket.Enabled = enabled;
            txtPrefix.Enabled = enabled;
            txtAccessKey.Enabled = enabled;
            txtSecret.Enabled = enabled;
            txtSessionToken.Enabled = enabled;
            txtRegion.Enabled = enabled;
            btnBrowse.Enabled = enabled;
            btnStart.Enabled = enabled;
        }

        private void HandleTimerTick(object sender, EventArgs e)
        {
            ReadProgressEvents();
            if (uploadProcess != null && running && uploadProcess.HasExited)
            {
                FinishUpload();
            }
        }

        private void FinishUpload()
        {
            Process process = uploadProcess;
            if (process == null)
            {
                return;
            }

            try { process.WaitForExit(); } catch { }
            ReadProgressEvents();

            int exitCode = 0;
            try { exitCode = process.ExitCode; } catch { }

            string stderrText;
            string stdoutText;
            lock (outputLock)
            {
                stderrText = errorBuffer.ToString().Trim();
                stdoutText = outputBuffer.ToString().Trim();
            }

            bool wasDone = sawDone;
            running = false;
            uploadProcess = null;
            uiTimer.Stop();
            try { process.Dispose(); } catch { }

            CleanupTempFiles();
            SetInputsEnabled(true);

            if (!wasDone && exitCode != 0)
            {
                string message = stderrText.Length > 0 ? stderrText : stdoutText;
                if (message.Length == 0)
                {
                    message = "The upload process exited with code " + exitCode + ".";
                }
                lblStatus.Text = "Upload failed.";
                lblSummary.Text = "Upload failed. See the error message for details.";
                MessageBox.Show(this, message, "Upload failed", MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
            else if (!wasDone)
            {
                lblStatus.Text = "Upload finished.";
            }
        }

        private void HandleFormClosing(object sender, FormClosingEventArgs e)
        {
            if (running && uploadProcess != null)
            {
                DialogResult result = MessageBox.Show(
                    this,
                    "An upload is still running.\n\nQuit anyway? Any in-progress multipart upload may be left incomplete in S3.",
                    "Upload in progress",
                    MessageBoxButtons.YesNo,
                    MessageBoxIcon.Warning,
                    MessageBoxDefaultButton.Button2);
                if (result != DialogResult.Yes)
                {
                    e.Cancel = true;
                    return;
                }

                try
                {
                    if (!uploadProcess.HasExited)
                    {
                        uploadProcess.Kill();
                    }
                }
                catch
                {
                }
                running = false;
                uiTimer.Stop();
                try { uploadProcess.Dispose(); } catch { }
                uploadProcess = null;
                CleanupTempFiles();
            }

            SaveSettings();
        }

        private void ReadProgressEvents()
        {
            if (string.IsNullOrEmpty(tempProgressPath) || !File.Exists(tempProgressPath))
            {
                return;
            }

            try
            {
                using (FileStream stream = new FileStream(
                    tempProgressPath,
                    FileMode.Open,
                    FileAccess.Read,
                    FileShare.ReadWrite | FileShare.Delete))
                {
                    stream.Seek(progressOffset, SeekOrigin.Begin);
                    byte[] buffer = new byte[8192];
                    int read;
                    while ((read = stream.Read(buffer, 0, buffer.Length)) > 0)
                    {
                        progressOffset += read;
                        for (int i = 0; i < read; i++)
                        {
                            byte value = buffer[i];
                            if (value == (byte)'\n')
                            {
                                if (progressBytes.Count > 0)
                                {
                                    string line = Encoding.UTF8.GetString(progressBytes.ToArray()).Trim();
                                    progressBytes.Clear();
                                    if (line.Length > 0)
                                    {
                                        HandleEvent(line);
                                    }
                                }
                            }
                            else
                            {
                                progressBytes.Add(value);
                            }
                        }
                    }
                }
            }
            catch (IOException)
            {
            }
            catch (UnauthorizedAccessException)
            {
            }
        }

        private void HandleEvent(string line)
        {
            Dictionary<string, object> ev;
            try
            {
                line = line.TrimStart('\uFEFF');
                ev = Serializer.Deserialize<Dictionary<string, object>>(line);
            }
            catch
            {
                return;
            }
            if (ev == null)
            {
                return;
            }

            string type = GetString(ev, "type");
            if (type == "scan")
            {
                totalFiles = (int)GetLong(ev, "totalFiles");
                long totalBytes = GetLong(ev, "totalBytes");
                lblStatus.Text = "Found " + totalFiles + " file(s) (" + FormatSize(totalBytes) + ").";
            }
            else if (type == "file")
            {
                string status = GetString(ev, "status");
                string key = GetString(ev, "key");
                int fileNumber = (int)GetLong(ev, "fileNumber");
                int total = (int)GetLong(ev, "totalFiles");
                long size = GetLong(ev, "size");
                string message = GetString(ev, "message");

                ListViewItem item = GetOrCreateItem(key);
                if (item.SubItems[1].Text.Length == 0)
                {
                    item.SubItems[1].Text = FormatSize(size);
                }

                if (status == "uploading")
                {
                    currentKey = key;
                    currentFileNumber = fileNumber;
                    SetItemStatus(item, "Uploading...", Color.RoyalBlue, "");
                    lblStatus.Text = "Uploading " + fileNumber + "/" + total + ": " + key;
                }
                else if (status == "uploaded")
                {
                    SetItemStatus(item, "Uploaded", Color.ForestGreen, "Done");
                    lblStatus.Text = "Uploaded " + fileNumber + "/" + total + ": " + key;
                }
                else if (status == "skipped")
                {
                    SetItemStatus(item, "Skipped", Color.DarkGoldenrod,
                        message.Length > 0 ? message : "Already exists");
                    lblStatus.Text = "Skipped " + fileNumber + "/" + total + ": " + key;
                }
                else if (status == "failed")
                {
                    SetItemStatus(item, "Failed", Color.Firebrick,
                        message.Length > 0 ? message : "Failed");
                    lblStatus.Text = "Failed " + fileNumber + "/" + total + ": " + key;
                }
            }
            else if (type == "progress")
            {
                string key = GetString(ev, "key");
                long sent = GetLong(ev, "sent");
                long total = GetLong(ev, "total");
                string mode = GetString(ev, "mode");

                if (currentKey != null && key == currentKey)
                {
                    if (mode == "bytes" && total > 0)
                    {
                        int percent = (int)(sent * 100L / total);
                        if (percent > 100) percent = 100;
                        lblStatus.Text = "Uploading " + currentFileNumber + "/" + totalFiles + ": " + currentKey
                            + " - " + percent + "% (" + FormatSize(sent) + " / " + FormatSize(total) + ")";
                    }
                    else if (mode == "spin")
                    {
                        lblStatus.Text = "Uploading " + currentFileNumber + "/" + totalFiles + ": " + currentKey
                            + " - sending " + FormatSize(total) + "...";
                    }
                }
            }
            else if (type == "batch")
            {
                int completed = (int)GetLong(ev, "completed");
                int total = (int)GetLong(ev, "total");
                int uploaded = (int)GetLong(ev, "uploaded");
                int skipped = (int)GetLong(ev, "skipped");
                int failed = (int)GetLong(ev, "failed");
                int percent = total <= 0 ? 100 : (int)(completed * 100L / total);
                if (percent < 0) percent = 0;
                if (percent > 100) percent = 100;
                progressBar.Value = percent;
                lblSummary.Text = "Progress: uploaded " + uploaded + ", skipped " + skipped
                    + ", failed " + failed + " (" + completed + "/" + total + " files)";
            }
            else if (type == "done")
            {
                sawDone = true;
                int uploaded = (int)GetLong(ev, "uploaded");
                int skipped = (int)GetLong(ev, "skipped");
                int failed = (int)GetLong(ev, "failed");
                progressBar.Value = 100;
                lblSummary.Text = "Finished - Uploaded: " + uploaded + "   Skipped: " + skipped + "   Failed: " + failed;
                lblStatus.Text = failed > 0 ? "Finished with failures." : "Finished.";
                currentKey = null;
            }
        }

        private ListViewItem GetOrCreateItem(string key)
        {
            ListViewItem item;
            if (!fileItems.TryGetValue(key, out item))
            {
                item = new ListViewItem(key);
                item.SubItems.Add("");
                item.SubItems.Add("");
                item.SubItems.Add("");
                fileItems[key] = item;
                listFiles.Items.Add(item);
            }
            return item;
        }

        private static void SetItemStatus(ListViewItem item, string status, Color color, string detail)
        {
            item.SubItems[2].Text = status;
            item.SubItems[2].ForeColor = color;
            item.SubItems[3].Text = detail;
            item.SubItems[3].ForeColor = color;
        }

        private static string GetString(Dictionary<string, object> data, string key)
        {
            return UploadSupport.GetString(data, key);
        }

        private static long GetLong(Dictionary<string, object> data, string key)
        {
            return UploadSupport.GetLong(data, key);
        }

        private static string FormatSize(long bytes)
        {
            if (bytes >= 1024L * 1024L * 1024L)
            {
                return (bytes / (1024.0 * 1024.0 * 1024.0)).ToString("N2") + " GB";
            }
            if (bytes >= 1024L * 1024L)
            {
                return (bytes / (1024.0 * 1024.0)).ToString("N1") + " MB";
            }
            if (bytes >= 1024L)
            {
                return (bytes / 1024.0).ToString("N1") + " KB";
            }
            return bytes + " B";
        }

        private void CleanupTempFiles()
        {
            try
            {
                if (!string.IsNullOrEmpty(tempScriptPath) && File.Exists(tempScriptPath))
                {
                    File.Delete(tempScriptPath);
                }
            }
            catch
            {
            }
            try
            {
                if (!string.IsNullOrEmpty(tempProgressPath) && File.Exists(tempProgressPath))
                {
                    File.Delete(tempProgressPath);
                }
            }
            catch
            {
            }
            tempScriptPath = null;
            tempProgressPath = null;
        }
    }

    internal static class Program
    {
        [STAThread]
        private static int Main(string[] args)
        {
            if (args != null)
            {
                for (int i = 0; i < args.Length; i++)
                {
                    if (string.Equals(args[i], "--run-scheduled", StringComparison.OrdinalIgnoreCase))
                    {
                        return ScheduledRunner.Run();
                    }
                }
            }

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new MainForm());
            return 0;
        }
    }
}

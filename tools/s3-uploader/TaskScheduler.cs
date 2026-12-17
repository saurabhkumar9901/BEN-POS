using System;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Security;
using System.Security.Principal;
using System.Text;
using System.Xml;

namespace BenposS3Uploader
{
    internal sealed class ProcessResult
    {
        public int ExitCode { get; set; }
        public string Stdout { get; set; }
        public string Stderr { get; set; }
    }

    internal sealed class ScheduledTaskInfo
    {
        public bool Exists { get; set; }
        public bool Enabled { get; set; }
        public DateTime? RunOnceAt { get; set; }
        public bool RunAtLogon { get; set; }
        public int? LastResult { get; set; }
        public string NextRunText { get; set; }
    }

    internal static class TaskSchedulerService
    {
        public const string TaskName = @"\BenposS3Uploader\ScheduledUpload";

        public static void SaveSchedule(
            string exePath,
            bool runOnce,
            DateTime runOnceAt,
            bool runAtLogon,
            bool enabled)
        {
            string xml = BuildTaskXml(exePath, runOnce, runOnceAt, runAtLogon, enabled);
            string tempPath = Path.Combine(
                Path.GetTempPath(),
                "benpos-task-" + Guid.NewGuid().ToString("N") + ".xml");

            try
            {
                File.WriteAllText(tempPath, xml, Encoding.Unicode);
                ProcessResult result = RunSchtasks(
                    "/Create /XML " + UploadSupport.QuoteArgument(tempPath)
                    + " /TN " + UploadSupport.QuoteArgument(TaskName)
                    + " /F");
                if (result.ExitCode != 0)
                {
                    throw new InvalidOperationException(GetError(result));
                }
                if (!enabled)
                {
                    SetEnabled(false);
                }
            }
            finally
            {
                try
                {
                    if (File.Exists(tempPath))
                    {
                        File.Delete(tempPath);
                    }
                }
                catch
                {
                }
            }
        }

        public static void Remove()
        {
            ProcessResult result = RunSchtasks(
                "/Delete /TN " + UploadSupport.QuoteArgument(TaskName) + " /F");
            if (result.ExitCode != 0)
            {
                throw new InvalidOperationException(GetError(result));
            }
        }

        public static void SetEnabled(bool enabled)
        {
            string flag = enabled ? "/ENABLE" : "/DISABLE";
            ProcessResult result = RunSchtasks(
                "/Change /TN " + UploadSupport.QuoteArgument(TaskName) + " " + flag);
            if (result.ExitCode != 0)
            {
                throw new InvalidOperationException(GetError(result));
            }
        }

        public static ScheduledTaskInfo Query()
        {
            ScheduledTaskInfo info = new ScheduledTaskInfo();
            info.Enabled = true;

            ProcessResult xmlResult = RunSchtasks(
                "/Query /TN " + UploadSupport.QuoteArgument(TaskName) + " /XML");
            if (xmlResult.ExitCode != 0)
            {
                info.Exists = false;
                return info;
            }

            info.Exists = true;
            try
            {
                XmlDocument document = new XmlDocument();
                document.LoadXml(xmlResult.Stdout);

                XmlNodeList triggerNodes = document.SelectNodes("//*[local-name()='Triggers']/*");
                if (triggerNodes != null)
                {
                    foreach (XmlNode node in triggerNodes)
                    {
                        if (node.LocalName == "TimeTrigger")
                        {
                            foreach (XmlNode child in node.ChildNodes)
                            {
                                if (child.LocalName == "StartBoundary")
                                {
                                    DateTime parsed;
                                    if (DateTime.TryParse(
                                        child.InnerText,
                                        CultureInfo.InvariantCulture,
                                        DateTimeStyles.None,
                                        out parsed))
                                    {
                                        info.RunOnceAt = parsed;
                                    }
                                }
                            }
                        }
                        else if (node.LocalName == "LogonTrigger")
                        {
                            info.RunAtLogon = true;
                        }
                    }
                }

                XmlNode settingEnabled = document.SelectSingleNode(
                    "//*[local-name()='Settings']/*[local-name()='Enabled']");
                if (settingEnabled != null)
                {
                    info.Enabled = !string.Equals(
                        settingEnabled.InnerText.Trim(),
                        "false",
                        StringComparison.OrdinalIgnoreCase);
                }
            }
            catch
            {
            }

            ProcessResult listResult = RunSchtasks(
                "/Query /TN " + UploadSupport.QuoteArgument(TaskName) + " /FO LIST /V");
            if (listResult.ExitCode == 0)
            {
                foreach (string rawLine in listResult.Stdout.Split(new char[] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries))
                {
                    int separator = rawLine.IndexOf(':');
                    if (separator <= 0)
                    {
                        continue;
                    }
                    string key = rawLine.Substring(0, separator).Trim();
                    string value = rawLine.Substring(separator + 1).Trim();
                    if (key.Equals("Scheduled Task State", StringComparison.OrdinalIgnoreCase))
                    {
                        info.Enabled = value.IndexOf("Disabled", StringComparison.OrdinalIgnoreCase) < 0;
                    }
                    else if (key.Equals("Last Result", StringComparison.OrdinalIgnoreCase))
                    {
                        int lastResult;
                        if (int.TryParse(value, NumberStyles.Integer, CultureInfo.InvariantCulture, out lastResult))
                        {
                            info.LastResult = lastResult;
                        }
                    }
                    else if (key.Equals("Next Run Time", StringComparison.OrdinalIgnoreCase))
                    {
                        info.NextRunText = value;
                    }
                }
            }

            return info;
        }

        private static string BuildTaskXml(
            string exePath,
            bool runOnce,
            DateTime runOnceAt,
            bool runAtLogon,
            bool enabled)
        {
            string user = WindowsIdentity.GetCurrent().Name;
            StringBuilder xml = new StringBuilder();
            xml.AppendLine("<?xml version=\"1.0\" encoding=\"UTF-16\"?>");
            xml.AppendLine("<Task version=\"1.2\" xmlns=\"http://schemas.microsoft.com/windows/2004/02/mit/task\">");
            xml.AppendLine("  <RegistrationInfo>");
            xml.AppendLine("    <Description>Uploads the saved BenPOS source folder to S3.</Description>");
            xml.AppendLine("  </RegistrationInfo>");
            xml.AppendLine("  <Triggers>");
            if (runOnce)
            {
                xml.AppendLine("    <TimeTrigger>");
                xml.AppendLine("      <StartBoundary>"
                    + runOnceAt.ToString("yyyy-MM-ddTHH:mm:ss", CultureInfo.InvariantCulture)
                    + "</StartBoundary>");
                xml.AppendLine("      <Enabled>true</Enabled>");
                xml.AppendLine("    </TimeTrigger>");
            }
            if (runAtLogon)
            {
                xml.AppendLine("    <LogonTrigger>");
                xml.AppendLine("      <Enabled>true</Enabled>");
                xml.AppendLine("      <UserId>" + SecurityElement.Escape(user) + "</UserId>");
                xml.AppendLine("    </LogonTrigger>");
            }
            xml.AppendLine("  </Triggers>");
            xml.AppendLine("  <Principals>");
            xml.AppendLine("    <Principal id=\"Author\">");
            xml.AppendLine("      <UserId>" + SecurityElement.Escape(user) + "</UserId>");
            xml.AppendLine("      <LogonType>InteractiveToken</LogonType>");
            xml.AppendLine("      <RunLevel>LeastPrivilege</RunLevel>");
            xml.AppendLine("    </Principal>");
            xml.AppendLine("  </Principals>");
            xml.AppendLine("  <Settings>");
            xml.AppendLine("    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>");
            xml.AppendLine("    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>");
            xml.AppendLine("    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>");
            xml.AppendLine("    <AllowHardTerminate>true</AllowHardTerminate>");
            xml.AppendLine("    <StartWhenAvailable>true</StartWhenAvailable>");
            xml.AppendLine("    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>");
            xml.AppendLine("    <IdleSettings>");
            xml.AppendLine("      <StopOnIdleEnd>false</StopOnIdleEnd>");
            xml.AppendLine("      <RestartOnIdle>false</RestartOnIdle>");
            xml.AppendLine("    </IdleSettings>");
            xml.AppendLine("    <AllowStartOnDemand>true</AllowStartOnDemand>");
            xml.AppendLine("    <Enabled>" + (enabled ? "true" : "false") + "</Enabled>");
            xml.AppendLine("    <Hidden>false</Hidden>");
            xml.AppendLine("    <RunOnlyIfIdle>false</RunOnlyIfIdle>");
            xml.AppendLine("    <WakeToRun>false</WakeToRun>");
            xml.AppendLine("    <ExecutionTimeLimit>PT72H</ExecutionTimeLimit>");
            xml.AppendLine("    <Priority>7</Priority>");
            xml.AppendLine("  </Settings>");
            xml.AppendLine("  <Actions Context=\"Author\">");
            xml.AppendLine("    <Exec>");
            string command = exePath.IndexOf(' ') >= 0 ? "\"" + exePath + "\"" : exePath;
            xml.AppendLine("      <Command>" + SecurityElement.Escape(command) + "</Command>");
            xml.AppendLine("      <Arguments>--run-scheduled</Arguments>");
            xml.AppendLine("      <WorkingDirectory>"
                + SecurityElement.Escape(Path.GetDirectoryName(exePath))
                + "</WorkingDirectory>");
            xml.AppendLine("    </Exec>");
            xml.AppendLine("  </Actions>");
            xml.AppendLine("</Task>");
            return xml.ToString();
        }

        private static string GetError(ProcessResult result)
        {
            string message = (result.Stderr ?? "").Trim();
            if (message.Length == 0)
            {
                message = (result.Stdout ?? "").Trim();
            }
            if (message.Length == 0)
            {
                message = "schtasks exited with code " + result.ExitCode + ".";
            }
            return message;
        }

        private static ProcessResult RunSchtasks(string arguments)
        {
            ProcessStartInfo startInfo = new ProcessStartInfo();
            startInfo.FileName = "schtasks.exe";
            startInfo.Arguments = arguments;
            startInfo.UseShellExecute = false;
            startInfo.CreateNoWindow = true;
            startInfo.RedirectStandardOutput = true;
            startInfo.RedirectStandardError = true;

            StringBuilder stdout = new StringBuilder();
            StringBuilder stderr = new StringBuilder();
            object gate = new object();

            using (Process process = new Process())
            {
                process.StartInfo = startInfo;
                process.OutputDataReceived += delegate(object sender, DataReceivedEventArgs args)
                {
                    if (args.Data != null)
                    {
                        lock (gate) { stdout.AppendLine(args.Data); }
                    }
                };
                process.ErrorDataReceived += delegate(object sender, DataReceivedEventArgs args)
                {
                    if (args.Data != null)
                    {
                        lock (gate) { stderr.AppendLine(args.Data); }
                    }
                };
                process.Start();
                process.BeginOutputReadLine();
                process.BeginErrorReadLine();
                process.WaitForExit();

                ProcessResult result = new ProcessResult();
                result.ExitCode = process.ExitCode;
                lock (gate)
                {
                    result.Stdout = stdout.ToString();
                    result.Stderr = stderr.ToString();
                }
                return result;
            }
        }
    }
}

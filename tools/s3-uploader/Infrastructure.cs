using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Reflection;
using System.Text;
using System.Web.Script.Serialization;

namespace BenposS3Uploader
{
    public sealed class UploadSettings
    {
        public string Source { get; set; }
        public string Bucket { get; set; }
        public string Prefix { get; set; }
        public string AccessKey { get; set; }
        public string SecretKey { get; set; }
        public string SessionToken { get; set; }
        public string Region { get; set; }
    }

    public sealed class LastRunStatus
    {
        public string Timestamp { get; set; }
        public int ExitCode { get; set; }
        public int Uploaded { get; set; }
        public int Skipped { get; set; }
        public int Failed { get; set; }
        public string LogPath { get; set; }
        public string Message { get; set; }
        public string Source { get; set; }
        public string Bucket { get; set; }
        public string Prefix { get; set; }
    }

    internal static class SettingsStore
    {
        public static readonly JavaScriptSerializer Serializer = new JavaScriptSerializer();

        private static string BaseDirectory
        {
            get
            {
                return Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
                    "BenposS3Uploader");
            }
        }

        public static string SettingsPath
        {
            get { return Path.Combine(BaseDirectory, "settings.json"); }
        }

        public static string LogsDirectory
        {
            get { return Path.Combine(BaseDirectory, "logs"); }
        }

        public static string LastRunPath
        {
            get { return Path.Combine(BaseDirectory, "last-run.json"); }
        }

        public static UploadSettings LoadSettings()
        {
            try
            {
                if (File.Exists(SettingsPath))
                {
                    string text = File.ReadAllText(SettingsPath, Encoding.UTF8);
                    if (!string.IsNullOrWhiteSpace(text))
                    {
                        UploadSettings settings = Serializer.Deserialize<UploadSettings>(text);
                        if (settings != null)
                        {
                            return settings;
                        }
                    }
                }
            }
            catch
            {
            }
            return new UploadSettings();
        }

        public static void SaveSettings(UploadSettings settings)
        {
            try
            {
                Directory.CreateDirectory(BaseDirectory);
                File.WriteAllText(
                    SettingsPath,
                    Serializer.Serialize(settings),
                    new UTF8Encoding(false));
            }
            catch
            {
                // Saving preferences is best effort.
            }
        }

        public static LastRunStatus LoadLastRun()
        {
            try
            {
                if (File.Exists(LastRunPath))
                {
                    string text = File.ReadAllText(LastRunPath, Encoding.UTF8);
                    if (!string.IsNullOrWhiteSpace(text))
                    {
                        return Serializer.Deserialize<LastRunStatus>(text);
                    }
                }
            }
            catch
            {
            }
            return null;
        }

        public static void SaveLastRun(LastRunStatus status)
        {
            try
            {
                Directory.CreateDirectory(BaseDirectory);
                File.WriteAllText(
                    LastRunPath,
                    Serializer.Serialize(status),
                    new UTF8Encoding(false));
            }
            catch
            {
            }
        }
    }

    internal static class UploadSupport
    {
        public static string ValidateSettings(UploadSettings settings)
        {
            string source = (settings.Source ?? "").Trim();
            string bucket = (settings.Bucket ?? "").Trim();
            string accessKey = (settings.AccessKey ?? "").Trim();
            string secret = (settings.SecretKey ?? "").Trim();

            if (source.Length == 0 || !Directory.Exists(source))
            {
                return "Select an existing source folder.";
            }
            if (bucket.Length == 0)
            {
                return "Enter a bucket name.";
            }
            if ((accessKey.Length == 0) != (secret.Length == 0))
            {
                return "Enter both Access key ID and Secret access key, or leave both blank to use the default AWS CLI profile.";
            }
            return null;
        }

        public static void ConfigureEnvironment(ProcessStartInfo startInfo, UploadSettings settings)
        {
            string accessKey = (settings.AccessKey ?? "").Trim();
            string secret = (settings.SecretKey ?? "").Trim();
            string sessionToken = (settings.SessionToken ?? "").Trim();
            string region = (settings.Region ?? "").Trim();

            if (accessKey.Length > 0)
            {
                startInfo.EnvironmentVariables["AWS_ACCESS_KEY_ID"] = accessKey;
                startInfo.EnvironmentVariables["AWS_SECRET_ACCESS_KEY"] = secret;
                if (sessionToken.Length > 0)
                {
                    startInfo.EnvironmentVariables["AWS_SESSION_TOKEN"] = sessionToken;
                }
                else
                {
                    startInfo.EnvironmentVariables.Remove("AWS_SESSION_TOKEN");
                }
            }
            if (region.Length > 0)
            {
                startInfo.EnvironmentVariables["AWS_DEFAULT_REGION"] = region;
                startInfo.EnvironmentVariables["AWS_REGION"] = region;
            }
        }

        public static string BuildPowerShellArguments(
            string scriptPath,
            string source,
            string bucket,
            string prefix,
            string progressPath)
        {
            return "-NoLogo -NoProfile -ExecutionPolicy Bypass -File " + QuoteArgument(scriptPath)
                + " -Source " + QuoteArgument(source)
                + " -Bucket " + QuoteArgument(bucket)
                + " -Prefix " + QuoteArgument(prefix)
                + " -ProgressFile " + QuoteArgument(progressPath);
        }

        public static string QuoteArgument(string argument)
        {
            if (argument == null)
            {
                argument = "";
            }
            if (argument.Length > 0 && argument.IndexOfAny(new char[] { ' ', '\t', '\n', '\v', '"' }) < 0)
            {
                return argument;
            }

            StringBuilder builder = new StringBuilder();
            builder.Append('"');
            int backslashes = 0;
            foreach (char character in argument)
            {
                if (character == '\\')
                {
                    backslashes++;
                    continue;
                }
                if (character == '"')
                {
                    builder.Append('\\', (backslashes * 2) + 1);
                    builder.Append('"');
                    backslashes = 0;
                    continue;
                }
                if (backslashes > 0)
                {
                    builder.Append('\\', backslashes);
                    backslashes = 0;
                }
                builder.Append(character);
            }
            if (backslashes > 0)
            {
                builder.Append('\\', backslashes * 2);
            }
            builder.Append('"');
            return builder.ToString();
        }

        public static string ExtractScriptToTemp()
        {
            Assembly assembly = Assembly.GetExecutingAssembly();
            string resourceName = null;
            foreach (string name in assembly.GetManifestResourceNames())
            {
                if (name.EndsWith("upload-to-s3.ps1", StringComparison.OrdinalIgnoreCase))
                {
                    resourceName = name;
                    break;
                }
            }
            if (resourceName == null)
            {
                throw new InvalidOperationException("The embedded upload script was not found.");
            }

            string path = Path.Combine(
                Path.GetTempPath(),
                "benpos-s3-uploader-" + Guid.NewGuid().ToString("N") + ".ps1");
            using (Stream resource = assembly.GetManifestResourceStream(resourceName))
            {
                if (resource == null)
                {
                    throw new InvalidOperationException("The embedded upload script could not be read.");
                }
                using (FileStream file = new FileStream(path, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                {
                    resource.CopyTo(file);
                }
            }
            return path;
        }

        public static string GetString(Dictionary<string, object> data, string key)
        {
            object value;
            if (data.TryGetValue(key, out value) && value != null)
            {
                return Convert.ToString(value);
            }
            return "";
        }

        public static long GetLong(Dictionary<string, object> data, string key)
        {
            object value;
            if (data.TryGetValue(key, out value) && value != null)
            {
                try { return Convert.ToInt64(value); } catch { }
            }
            return 0;
        }
    }

    internal static class ScheduledRunner
    {
        public static int Run()
        {
            UploadSettings settings = SettingsStore.LoadSettings();
            LastRunStatus status = new LastRunStatus();
            status.Timestamp = DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss", CultureInfo.InvariantCulture);
            status.Source = (settings.Source ?? "").Trim();
            status.Bucket = (settings.Bucket ?? "").Trim();
            status.Prefix = (settings.Prefix ?? "").Trim();
            status.LogPath = BuildLogPath();

            string validationError = UploadSupport.ValidateSettings(settings);
            if (validationError != null)
            {
                status.ExitCode = 1;
                status.Message = validationError;
                TryWriteFailureLog(status);
                SettingsStore.SaveLastRun(status);
                return 1;
            }

            string scriptPath = null;
            string progressPath = null;
            StreamWriter logWriter = null;
            object logLock = new object();
            StringBuilder errorText = new StringBuilder();

            try
            {
                logWriter = new StreamWriter(status.LogPath, false, new UTF8Encoding(false));
                logWriter.AutoFlush = true;
                logWriter.WriteLine("BenPOS S3 Uploader - scheduled run");
                logWriter.WriteLine("Started: " + status.Timestamp);
                logWriter.WriteLine("Source: " + status.Source);
                logWriter.WriteLine("Bucket: " + status.Bucket);
                logWriter.WriteLine("Folder name in S3: " + (status.Prefix.Length > 0 ? status.Prefix : "(bucket root)"));
                logWriter.WriteLine("");

                scriptPath = UploadSupport.ExtractScriptToTemp();
                progressPath = Path.Combine(
                    Path.GetTempPath(),
                    "benpos-s3-uploader-" + Guid.NewGuid().ToString("N") + ".jsonl");

                ProcessStartInfo startInfo = new ProcessStartInfo();
                startInfo.FileName = "powershell.exe";
                startInfo.Arguments = UploadSupport.BuildPowerShellArguments(
                    scriptPath, status.Source, status.Bucket, status.Prefix, progressPath);
                startInfo.UseShellExecute = false;
                startInfo.CreateNoWindow = true;
                startInfo.RedirectStandardOutput = true;
                startInfo.RedirectStandardError = true;
                UploadSupport.ConfigureEnvironment(startInfo, settings);

                using (Process process = new Process())
                {
                    process.StartInfo = startInfo;
                    process.OutputDataReceived += delegate(object sender, DataReceivedEventArgs args)
                    {
                        if (args.Data != null)
                        {
                            lock (logLock)
                            {
                                try { logWriter.WriteLine(args.Data); } catch { }
                            }
                        }
                    };
                    process.ErrorDataReceived += delegate(object sender, DataReceivedEventArgs args)
                    {
                        if (args.Data != null)
                        {
                            lock (logLock)
                            {
                                try { logWriter.WriteLine(args.Data); } catch { }
                            }
                            errorText.AppendLine(args.Data);
                        }
                    };
                    process.Start();
                    process.BeginOutputReadLine();
                    process.BeginErrorReadLine();
                    process.WaitForExit();
                    status.ExitCode = process.ExitCode;
                }

                ReadProgressSummary(progressPath, status);
                if (status.ExitCode != 0)
                {
                    string message = errorText.ToString().Trim();
                    if (message.Length == 0)
                    {
                        message = "The upload process exited with code " + status.ExitCode + ".";
                    }
                    status.Message = message;
                }

                lock (logLock)
                {
                    logWriter.WriteLine("");
                    logWriter.WriteLine("Finished: " + DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss", CultureInfo.InvariantCulture));
                    logWriter.WriteLine("Exit code: " + status.ExitCode);
                    logWriter.WriteLine("Uploaded: " + status.Uploaded + ", Skipped: " + status.Skipped + ", Failed: " + status.Failed);
                    if (!string.IsNullOrEmpty(status.Message))
                    {
                        logWriter.WriteLine("Message: " + status.Message);
                    }
                }
            }
            catch (Exception ex)
            {
                status.ExitCode = 1;
                status.Message = ex.Message;
                if (logWriter != null)
                {
                    lock (logLock)
                    {
                        try
                        {
                            logWriter.WriteLine("");
                            logWriter.WriteLine("ERROR: " + ex.Message);
                        }
                        catch
                        {
                        }
                    }
                }
                else
                {
                    TryWriteFailureLog(status);
                }
            }
            finally
            {
                if (logWriter != null)
                {
                    try { logWriter.Dispose(); } catch { }
                }
                DeleteFileQuietly(scriptPath);
                DeleteFileQuietly(progressPath);
            }

            SettingsStore.SaveLastRun(status);
            return status.ExitCode;
        }

        private static string BuildLogPath()
        {
            try
            {
                Directory.CreateDirectory(SettingsStore.LogsDirectory);
            }
            catch
            {
            }
            return Path.Combine(
                SettingsStore.LogsDirectory,
                "upload-" + DateTime.Now.ToString("yyyyMMdd-HHmmss-fff", CultureInfo.InvariantCulture) + ".log");
        }

        private static void TryWriteFailureLog(LastRunStatus status)
        {
            try
            {
                Directory.CreateDirectory(SettingsStore.LogsDirectory);
                File.WriteAllText(
                    status.LogPath,
                    "BenPOS S3 Uploader - scheduled run\r\nStarted: " + status.Timestamp
                        + "\r\nERROR: " + status.Message + "\r\n",
                    new UTF8Encoding(false));
            }
            catch
            {
            }
        }

        private static void ReadProgressSummary(string progressPath, LastRunStatus status)
        {
            if (string.IsNullOrEmpty(progressPath) || !File.Exists(progressPath))
            {
                return;
            }
            try
            {
                foreach (string rawLine in File.ReadAllLines(progressPath, Encoding.UTF8))
                {
                    string line = rawLine.Trim().TrimStart('\uFEFF');
                    if (line.Length == 0)
                    {
                        continue;
                    }
                    try
                    {
                        Dictionary<string, object> ev =
                            SettingsStore.Serializer.Deserialize<Dictionary<string, object>>(line);
                        if (ev == null || UploadSupport.GetString(ev, "type") != "done")
                        {
                            continue;
                        }
                        status.Uploaded = (int)UploadSupport.GetLong(ev, "uploaded");
                        status.Skipped = (int)UploadSupport.GetLong(ev, "skipped");
                        status.Failed = (int)UploadSupport.GetLong(ev, "failed");
                    }
                    catch
                    {
                    }
                }
            }
            catch
            {
            }
        }

        private static void DeleteFileQuietly(string path)
        {
            try
            {
                if (!string.IsNullOrEmpty(path) && File.Exists(path))
                {
                    File.Delete(path);
                }
            }
            catch
            {
            }
        }
    }
}

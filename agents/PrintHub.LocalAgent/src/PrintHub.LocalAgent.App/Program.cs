using System.Text.Json;
using Microsoft.Win32;
using PrintHub.LocalAgent.Core.Models;

namespace PrintHub.LocalAgent.App;

internal static class ConfigStorage
{
    public static string AppDataDir => Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "PrintHubLocalAgent");

    private static string ConfigPath => Path.Combine(AppDataDir, "agent-config.json");

    public static AgentConfig Load()
    {
        Directory.CreateDirectory(AppDataDir);
        if (!File.Exists(ConfigPath)) return new AgentConfig();
        try
        {
            var cfg = JsonSerializer.Deserialize<AgentConfig>(File.ReadAllText(ConfigPath))
                      ?? new AgentConfig();
            if (string.IsNullOrWhiteSpace(cfg.ApiBaseUrl) || cfg.ApiBaseUrl.Contains("localhost:4000"))
            {
                cfg.ApiBaseUrl = "https://printhub-api-u122.onrender.com";
            }
            return cfg;
        }
        catch
        {
            return new AgentConfig();
        }
    }

    public static void Save(AgentConfig cfg)
    {
        Directory.CreateDirectory(AppDataDir);
        File.WriteAllText(ConfigPath, JsonSerializer.Serialize(cfg, new JsonSerializerOptions { WriteIndented = true }));
        SetWindowsStartup(cfg.AutoStartWithWindows);
    }

    public static void SetWindowsStartup(bool enabled)
    {
        try
        {
            using var key = Registry.CurrentUser.OpenSubKey(
                @"SOFTWARE\Microsoft\Windows\CurrentVersion\Run", writable: true);
            if (key is null) return;

            const string appName = "PrintHubLocalAgent";
            if (enabled)
            {
                var exePath = Environment.ProcessPath;
                if (!string.IsNullOrWhiteSpace(exePath))
                    key.SetValue(appName, $"\"{exePath}\" --background");
            }
            else
            {
                key.DeleteValue(appName, throwOnMissingValue: false);
            }
        }
        catch
        {
            // Ignore registry permission errors if restricted by policy
        }
    }
}

internal static class Program
{
    [STAThread]
    static void Main(string[] args)
    {
        using var mutex = new Mutex(true, "PrintHub.LocalAgent.SingleInstance", out bool createdNew);
        if (!createdNew)
        {
            if (!args.Contains("--background", StringComparer.OrdinalIgnoreCase))
            {
                MessageBox.Show(
                    "Print Hub Local Agent is already running in your Windows system tray (near the clock).",
                    "Print Hub Local Agent",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Information);
            }
            return;
        }

        ApplicationConfiguration.Initialize();
        var config = ConfigStorage.Load();
        bool startInBackground = args.Contains("--background", StringComparer.OrdinalIgnoreCase);

        if (string.IsNullOrWhiteSpace(config.DeviceId) || string.IsNullOrWhiteSpace(config.DeviceSecret))
        {
            using var wizard = new SetupWizardForm(config);
            if (wizard.ShowDialog() != DialogResult.OK)
            {
                return;
            }
            config = wizard.ResultConfig;
            startInBackground = false;
        }

        ConfigStorage.SetWindowsStartup(config.AutoStartWithWindows);
        Application.Run(new MainStatusForm(config, startInBackground));
    }
}

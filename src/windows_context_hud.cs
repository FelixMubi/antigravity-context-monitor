using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Globalization;
using System.Net.Http;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Automation;
using System.Windows.Forms;

namespace ContextMonitor
{
    public sealed class LayoutPayload
    {
        public string theme = "light";
        public string surfaceColor;
        public double sidebarWidthPx = 256;
        public bool auxPaneOpen;
        public double auxPaneWidthPct = 43;
    }

    public sealed class ConversationPayload
    {
        public long contextTokens;
        public long contextLimit;
        public double contextPercent;
        public long cacheReadTokens;
        public double cacheHitRate;
        public long uncachedInputTokens;
        public long outputTokens;
        public double cumulativeCacheHitRate;
        public string modelLabel;
        public string runState;
    }

    public sealed class MetricsPayload
    {
        public bool ok;
        public bool hudVisible = true;
        public bool hudLocked;
        public bool alwaysOnTop;
        public bool compactMode;
        public string positionPreset = "bottom-input";
        public double offsetX;
        public double offsetY;
        public double opacity = 0.96;
        public LayoutPayload layout = new LayoutPayload();
        public ConversationPayload activeConversation;
        public UsagePayload usage;
    }

    public sealed class QuotaBucketPayload
    {
        public string window;
        public double? remainingPercent;
        public string resetAt;
        public bool disabled;
    }

    public sealed class UsagePayload
    {
        public bool available;
        public string groupLabel;
        public string selectedModel;
        public bool stale;
        public QuotaBucketPayload[] buckets;
    }

    internal sealed class HostInputSnapshot
    {
        internal string modelLabel;
        internal string conversationId;
        internal bool conversationKnown;
        internal Rectangle modelBounds;
        internal int nextControlLeft;

        internal static HostInputSnapshot Read(IntPtr window)
        {
            AutomationElement root = AutomationElement.FromHandle(window);
            AutomationElementCollection elements = root.FindAll(TreeScope.Descendants, new OrCondition(
                new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Button),
                new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Document)));
            HostInputSnapshot result = null;
            string conversationId = "";
            bool conversationKnown = false;
            foreach (AutomationElement element in elements)
            {
                if (element.Current.IsOffscreen) continue;
                string name = element.Current.Name ?? "";
                if (name.StartsWith("Select model, current: ", StringComparison.Ordinal) || name.StartsWith("Model: ", StringComparison.Ordinal))
                {
                    System.Windows.Rect bounds = element.Current.BoundingRectangle;
                    result = new HostInputSnapshot
                    {
                        modelLabel = name.Substring(name.IndexOf(": ", StringComparison.Ordinal) + 2).Split(new string[] { ". " }, StringSplitOptions.None)[0],
                        modelBounds = Rectangle.Round(new RectangleF((float)bounds.X, (float)bounds.Y, (float)bounds.Width, (float)bounds.Height)),
                        nextControlLeft = Int32.MaxValue
                    };
                }
                if (element.Current.ControlType != ControlType.Document) continue;
                object pattern;
                if (!element.TryGetCurrentPattern(ValuePattern.Pattern, out pattern)) continue;
                Uri documentUri;
                string value = ((ValuePattern)pattern).Current.Value;
                if (!Uri.TryCreate(value, UriKind.Absolute, out documentUri) || documentUri.Host != "127.0.0.1") continue;
                var match = System.Text.RegularExpressions.Regex.Match(documentUri.AbsolutePath, @"^/c/([0-9a-f-]{8,})", System.Text.RegularExpressions.RegexOptions.IgnoreCase);
                if (match.Success) conversationId = match.Groups[1].Value;
                if (match.Success || documentUri.AbsolutePath == "/") conversationKnown = true;
            }
            if (result == null) return null;
            result.conversationId = conversationId;
            result.conversationKnown = conversationKnown;
            foreach (AutomationElement element in elements)
            {
                if (element.Current.IsOffscreen || element.Current.ControlType != ControlType.Button) continue;
                System.Windows.Rect bounds = element.Current.BoundingRectangle;
                if (bounds.Left > result.modelBounds.Right && Math.Abs(bounds.Top - result.modelBounds.Top) < 10)
                    result.nextControlLeft = Math.Min(result.nextControlLeft, (int)Math.Floor(bounds.Left));
            }
            return result;
        }
    }

    internal static class Native
    {
        internal delegate bool EnumWindowsProc(IntPtr window, IntPtr parameter);
        [StructLayout(LayoutKind.Sequential)]
        internal struct Rect { public int Left, Top, Right, Bottom; }
        [StructLayout(LayoutKind.Sequential)]
        internal struct Point { public int X, Y; }
        [DllImport("user32.dll")] internal static extern bool EnumWindows(EnumWindowsProc callback, IntPtr parameter);
        [DllImport("user32.dll")] internal static extern bool IsWindowVisible(IntPtr window);
        [DllImport("user32.dll")] internal static extern bool IsIconic(IntPtr window);
        [DllImport("user32.dll")] internal static extern uint GetWindowThreadProcessId(IntPtr window, out uint processId);
        [DllImport("user32.dll")] internal static extern IntPtr GetForegroundWindow();
        [DllImport("user32.dll")] internal static extern bool GetClientRect(IntPtr window, out Rect rect);
        [DllImport("user32.dll")] internal static extern bool ClientToScreen(IntPtr window, ref Point point);
        [DllImport("user32.dll")] internal static extern uint GetDpiForWindow(IntPtr window);
        [DllImport("user32.dll")] internal static extern bool SetProcessDpiAwarenessContext(IntPtr context);
        [DllImport("user32.dll")] internal static extern bool SetProcessDPIAware();
        [DllImport("dwmapi.dll")] internal static extern int DwmGetWindowAttribute(IntPtr window, int attribute, out int value, int size);

        internal static Rectangle ClientBounds(IntPtr window)
        {
            Rect rect;
            Point origin = new Point();
            if (!GetClientRect(window, out rect) || !ClientToScreen(window, ref origin)) return Rectangle.Empty;
            return new Rectangle(origin.X, origin.Y, rect.Right - rect.Left, rect.Bottom - rect.Top);
        }
    }

    internal sealed class HudForm : Form
    {
        private readonly Uri apiUrl;
        private readonly Process parent;
        private readonly HttpClient http = new HttpClient(new HttpClientHandler { UseProxy = false })
        {
            Timeout = TimeSpan.FromMilliseconds(1500)
        };
        private readonly JavaScriptSerializer json = new JavaScriptSerializer();
        private readonly System.Windows.Forms.Timer pollTimer = new System.Windows.Forms.Timer { Interval = 650 };
        private readonly System.Windows.Forms.Timer windowTimer = new System.Windows.Forms.Timer { Interval = 120 };
        private readonly SemaphoreSlim saveGate = new SemaphoreSlim(1, 1);
        private readonly HashSet<uint> antigravityPids = new HashSet<uint>();
        private DateTime processRefresh = DateTime.MinValue;
        private DateTime lastResponse = DateTime.MinValue;
        private IntPtr targetWindow;
        private MetricsPayload metrics = new MetricsPayload();
        private double scale = 1;
        private Font textFont;
        private bool polling;
        private bool dragging;
        private bool closing;
        private int pendingSaves;
        private int localRevision;
        private Point dragOrigin;
        private double dragOffsetX;
        private double dragOffsetY;
        private bool compact;
        private string contextText;
        private string cacheText;
        private string detailsText;
        private int contextWidth;
        private int cacheWidth;
        private string quotaText;
        private int quotaWidth;
        private readonly ToolTip detailsTip = new ToolTip { AutoPopDelay = 15000, InitialDelay = 500 };
        private HostInputSnapshot hostInput;
        private IntPtr inputWindow;
        private DateTime inputReadAt = DateTime.MinValue;
        private bool readingInput;
        private Rectangle lockBounds;

        internal HudForm(Uri apiUrl, int parentPid)
        {
            this.apiUrl = apiUrl;
            parent = Process.GetProcessById(parentPid);
            // Open a handle to this parent process so PID reuse cannot keep an orphan HUD alive.
            IntPtr parentHandle = parent.Handle;
            FormBorderStyle = FormBorderStyle.None;
            ShowInTaskbar = false;
            TopMost = true;
            AutoScaleMode = AutoScaleMode.None;
            StartPosition = FormStartPosition.Manual;
            DoubleBuffered = true;
            SetFont(1);
            Size = new Size(480, 30);
            pollTimer.Tick += async delegate { await PollAsync(); };
            windowTimer.Tick += delegate { TrackWindow(); };
        }

        protected override bool ShowWithoutActivation { get { return true; } }
        protected override CreateParams CreateParams
        {
            get
            {
                CreateParams parameters = base.CreateParams;
                parameters.ExStyle |= 0x08000000 | 0x00000080; // WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW
                return parameters;
            }
        }

        internal void Start()
        {
            // Create the hidden tool window before the first asynchronous HTTP response.
            IntPtr windowHandle = Handle;
            pollTimer.Start();
            windowTimer.Start();
        }

        private void SetFont(double nextScale)
        {
            scale = nextScale;
            if (textFont != null) textFont.Dispose();
            textFont = new Font("Microsoft YaHei UI", (float)(10.5 * scale), FontStyle.Regular, GraphicsUnit.Pixel);
        }

        private async Task PollAsync()
        {
            if (polling || closing) return;
            polling = true;
            int revision = localRevision;
            try
            {
                string body = await http.GetStringAsync(apiUrl);
                MetricsPayload next = json.Deserialize<MetricsPayload>(body);
                if (closing || next == null || !next.ok) return;
                if (dragging || pendingSaves > 0 || revision != localRevision)
                {
                    next.offsetX = metrics.offsetX;
                    next.offsetY = metrics.offsetY;
                    next.hudLocked = metrics.hudLocked;
                }
                next.layout = next.layout ?? new LayoutPayload();
                metrics = next;
                BackColor = SurfaceColor(metrics.layout);
                TransparencyKey = BackColor;
                lastResponse = DateTime.UtcNow;
                Opacity = Math.Max(0.35, Math.Min(1, metrics.opacity));
                TrackWindow();
                Invalidate();
            }
            catch (HttpRequestException) { }
            catch (TaskCanceledException) { }
            catch (ArgumentException) { }
            catch (InvalidOperationException) { }
            finally { polling = false; }
        }

        private async void ObserveInputAsync()
        {
            if (readingInput || closing || (DateTime.UtcNow - inputReadAt).TotalMilliseconds < 800) return;
            readingInput = true;
            inputReadAt = DateTime.UtcNow;
            IntPtr window = targetWindow;
            try
            {
                HostInputSnapshot next = await Task.Run(() => HostInputSnapshot.Read(window));
                if (closing || targetWindow != window) return;
                hostInput = next;
                if (next == null) return;
                string body = json.Serialize(new { modelLabel = next.modelLabel, conversationId = next.conversationId, conversationKnown = next.conversationKnown });
                using (StringContent content = new StringContent(body, Encoding.UTF8, "application/json"))
                using (HttpResponseMessage response = await http.PostAsync(new Uri(apiUrl, "/api/hud-selection"), content)) { }
            }
            catch (Exception) { hostInput = null; }
            finally { readingInput = false; }
        }

        private void RefreshProcesses()
        {
            if ((DateTime.UtcNow - processRefresh).TotalSeconds < 2) return;
            processRefresh = DateTime.UtcNow;
            antigravityPids.Clear();
            foreach (Process process in Process.GetProcessesByName("Antigravity"))
            {
                using (process) antigravityPids.Add((uint)process.Id);
            }
        }

        private bool IsAntigravityWindow(IntPtr window)
        {
            uint pid;
            Native.GetWindowThreadProcessId(window, out pid);
            int cloaked;
            Native.DwmGetWindowAttribute(window, 14, out cloaked, sizeof(int));
            Rectangle bounds = Native.ClientBounds(window);
            return antigravityPids.Contains(pid) && Native.IsWindowVisible(window) &&
                !Native.IsIconic(window) && cloaked == 0 && bounds.Width >= 400 && bounds.Height >= 300;
        }

        private void TrackWindow()
        {
            if (closing) return;
            if (parent.HasExited)
            {
                Close();
                return;
            }
            RefreshProcesses();
            IntPtr foreground = Native.GetForegroundWindow();
            uint foregroundPid;
            Native.GetWindowThreadProcessId(foreground, out foregroundPid);
            bool antigravityForeground = antigravityPids.Contains(foregroundPid);
            if (IsAntigravityWindow(foreground)) targetWindow = foreground;
            if (!IsAntigravityWindow(targetWindow))
            {
                targetWindow = IntPtr.Zero;
                long largestArea = 0;
                Native.EnumWindows(delegate(IntPtr window, IntPtr parameter)
                {
                    if (!IsAntigravityWindow(window)) return true;
                    Rectangle candidate = Native.ClientBounds(window);
                    long area = (long)candidate.Width * candidate.Height;
                    if (area > largestArea)
                    {
                        targetWindow = window;
                        largestArea = area;
                    }
                    return true;
                }, IntPtr.Zero);
            }
            if (!metrics.hudVisible || targetWindow == IntPtr.Zero ||
                (!metrics.alwaysOnTop && !antigravityForeground) ||
                (DateTime.UtcNow - lastResponse).TotalSeconds > 5)
            {
                Hide();
                return;
            }

            double nextScale = Math.Max(96, Native.GetDpiForWindow(targetWindow)) / 96.0;
            if (Math.Abs(nextScale - scale) > 0.01) SetFont(nextScale);
            if (inputWindow != targetWindow)
            {
                inputWindow = targetWindow;
                hostInput = null;
                inputReadAt = DateTime.MinValue;
            }
            ObserveInputAsync();
            if (metrics.positionPreset == "bottom-input" && hostInput == null) { Hide(); return; }
            Rectangle host = Native.ClientBounds(targetWindow);
            double width = host.Width / scale;
            LayoutPayload layout = metrics.layout;
            double sidebar = layout.auxPaneOpen && width < 1280 ? 0 : Math.Min(layout.sidebarWidthPx, Math.Max(0, width - 600));
            double remaining = Math.Max(300, width - sidebar);
            double columnWidth = remaining * (layout.auxPaneOpen ? 1 - layout.auxPaneWidthPct / 100 : 1);
            compact = metrics.compactMode;
            int maximumWidth = (int)Math.Round(Math.Min(480, Math.Max(220, columnWidth - 32)) * scale);
            bool inline = metrics.positionPreset == "bottom-input" && hostInput != null;
            int inlineLeft = 0;
            int inlineRight = 0;
            if (inline)
            {
                inlineLeft = hostInput.modelBounds.Right + (int)Math.Round(8 * scale);
                inlineRight = Math.Min(host.Right - (int)Math.Round(12 * scale), hostInput.nextControlLeft - (int)Math.Round(8 * scale));
                maximumWidth = Math.Min(maximumWidth, inlineRight - inlineLeft);
                if (maximumWidth < (int)Math.Round(220 * scale)) { Hide(); return; }
            }
            Size contentSize = MeasureContent(maximumWidth);
            int pillWidth = contentSize.Width;
            int pillHeight = contentSize.Height;
            double columnLeft = host.Left + sidebar * scale;
            double left = columnLeft + (columnWidth * scale - pillWidth) / 2;
            double top = host.Bottom - pillHeight - 5 * scale;
            if (metrics.positionPreset == "bottom-left") left = columnLeft + 20 * scale;
            if (metrics.positionPreset == "bottom-right") left = columnLeft + columnWidth * scale - pillWidth - 20 * scale;
            if (metrics.positionPreset == "top-center") top = host.Top + 44 * scale;
            if (inline)
            {
                left = Math.Max(inlineLeft, Math.Min(inlineRight - pillWidth, inlineRight - pillWidth + metrics.offsetX * scale));
                top = hostInput.modelBounds.Top + (hostInput.modelBounds.Height - pillHeight) / 2.0;
            }

            Rectangle workArea = Screen.FromHandle(targetWindow).WorkingArea;
            int x = (int)Math.Round(left + (inline ? 0 : metrics.offsetX * scale));
            int y = (int)Math.Round(top + (inline ? 0 : metrics.offsetY * scale));
            x = Math.Max(workArea.Left, Math.Min(workArea.Right - pillWidth, x));
            y = Math.Max(workArea.Top, Math.Min(workArea.Bottom - pillHeight, y));
            Rectangle nextBounds = new Rectangle(x, y, pillWidth, pillHeight);
            if (Bounds != nextBounds) Bounds = nextBounds;
            if (!Visible) Show();
        }

        private static GraphicsPath Rounded(RectangleF bounds)
        {
            float diameter = bounds.Height;
            GraphicsPath path = new GraphicsPath();
            path.AddArc(bounds.Left, bounds.Top, diameter, diameter, 90, 180);
            path.AddArc(bounds.Right - diameter, bounds.Top, diameter, diameter, 270, 180);
            path.CloseFigure();
            return path;
        }

        protected override void OnSizeChanged(EventArgs e)
        {
            base.OnSizeChanged(e);
            if (Width <= 0 || Height <= 0) return;
            using (GraphicsPath path = Rounded(new RectangleF(0, 0, Width, Height)))
            {
                Region previous = Region;
                Region = new Region(path);
                if (previous != null) previous.Dispose();
            }
            Invalidate();
        }

        private static string Tokens(long count)
        {
            if (count >= 1000000) return (count / 1000000.0).ToString("0.##", CultureInfo.InvariantCulture) + "M";
            if (count >= 1000) return (count / 1000.0).ToString("0.#", CultureInfo.InvariantCulture) + "k";
            return count.ToString(CultureInfo.InvariantCulture);
        }

        private int TextWidth(string text)
        {
            return TextRenderer.MeasureText(text, textFont, Size.Empty,
                TextFormatFlags.NoPadding | TextFormatFlags.SingleLine).Width + (int)Math.Ceiling(2 * scale);
        }

        private Size MeasureContent(int maximumWidth)
        {
            int chromeWidth = (int)(18 * scale) + (int)(22 * scale) + (int)(4 * scale);
            int available = Math.Max(1, maximumWidth - chromeWidth);
            int gap = (int)(10 * scale);
            ConversationPayload conversation = metrics.activeConversation;
            quotaWidth = 0;
            quotaText = "";
            detailsText = "";
            UsagePayload usage = metrics.usage;
            QuotaBucketPayload weekly = FindBucket(usage, "weekly");
            QuotaBucketPayload fiveHour = FindBucket(usage, "5h");
            string quota = String.Format(CultureInfo.InvariantCulture, "周{0} · 5h{1}", QuotaPercent(weekly), QuotaPercent(fiveHour));
            if (usage != null && usage.stale) quota += "（旧）";
            string quotaDetails = String.Format("{0} 剩余额度 {1}{2}", usage == null ? "" : usage.groupLabel, quota, usage != null && usage.stale ? "（上次读取）" : "");
            if (conversation == null)
            {
                contextText = "上下文 —";
                cacheText = "缓存命中率 —";
            }
            else
            {
                contextText = String.Format(CultureInfo.InvariantCulture, "上下文 {0}/{1} ({2:0.0}%)",
                    Tokens(conversation.contextTokens), Tokens(conversation.contextLimit), conversation.contextPercent);
                cacheText = String.Format(CultureInfo.InvariantCulture, "缓存命中率 {0:0.0}%", conversation.cacheHitRate);
                detailsText = String.Format(CultureInfo.InvariantCulture,
                    "{0}\n上下文 {1:N0} / {2:N0} ({3:0.0}%)\n缓存命中率 {4:0.0}% · 累计 {5:0.0}%\n新增 {6:N0} · 输出 {7:N0}\n",
                    conversation.modelLabel, conversation.contextTokens, conversation.contextLimit, conversation.contextPercent,
                    conversation.cacheHitRate, conversation.cumulativeCacheHitRate, conversation.uncachedInputTokens, conversation.outputTokens);
            }
            if (usage != null) detailsText += usage.selectedModel + "\n" + (usage.available ? quotaDetails : "额度暂不可用");
            if (detailsTip.GetToolTip(this) != detailsText) detailsTip.SetToolTip(this, detailsText);
            cacheWidth = TextWidth(cacheText);
            string desiredQuota = usage != null && usage.available ? usage.groupLabel + " 剩余 " + quota : "额度暂不可用";
            if (compact || TextWidth(contextText) + gap + cacheWidth + gap + TextWidth(desiredQuota) > available)
                contextText = conversation == null ? "上下文 —" : String.Format(CultureInfo.InvariantCulture, "上下文{0:0.0}%", conversation.contextPercent);
            if (TextWidth(contextText) + gap + cacheWidth > available && conversation != null)
                contextText = String.Format(CultureInfo.InvariantCulture, "上下文{0:0}%", conversation.contextPercent);
            contextWidth = Math.Min(TextWidth(contextText), Math.Max(1, available - gap - cacheWidth));
            int coreWidth = contextWidth + gap + cacheWidth;
            if (!compact)
            {
                if (coreWidth + gap + TextWidth(desiredQuota) > available && usage != null && usage.available) desiredQuota = quota;
                if (coreWidth + gap + TextWidth(desiredQuota) <= available) { quotaText = desiredQuota; quotaWidth = TextWidth(quotaText); }
            }
            return new Size(Math.Min(maximumWidth, coreWidth + (quotaWidth > 0 ? gap + quotaWidth : 0) + chromeWidth), (int)Math.Round(24 * scale));
        }

        private static QuotaBucketPayload FindBucket(UsagePayload usage, string window)
        {
            if (usage == null || usage.buckets == null) return null;
            foreach (QuotaBucketPayload bucket in usage.buckets) if (bucket.window == window) return bucket;
            return null;
        }

        private static string QuotaPercent(QuotaBucketPayload bucket)
        {
            return bucket == null || bucket.disabled || !bucket.remainingPercent.HasValue ? "—" : bucket.remainingPercent.Value.ToString("0", CultureInfo.InvariantCulture) + "%";
        }

        private void DrawText(Graphics graphics, string text, Rectangle bounds, Color color)
        {
            TextRenderer.DrawText(graphics, text, textFont, bounds, color,
                TextFormatFlags.NoPadding | TextFormatFlags.VerticalCenter | TextFormatFlags.EndEllipsis | TextFormatFlags.SingleLine);
        }

        private static Color SurfaceColor(LayoutPayload layout)
        {
            int rgb;
            if (layout.surfaceColor != null && layout.surfaceColor.Length == 7 && layout.surfaceColor[0] == '#' &&
                Int32.TryParse(layout.surfaceColor.Substring(1), NumberStyles.HexNumber, CultureInfo.InvariantCulture, out rgb))
                return Color.FromArgb((rgb >> 16) & 255, (rgb >> 8) & 255, rgb & 255);
            return layout.theme == "dark" ? Color.FromArgb(7, 7, 8) : Color.White;
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            base.OnPaint(e);
            bool dark = metrics.layout.theme == "dark";
            Color background = SurfaceColor(metrics.layout);
            Color foreground = dark ? Color.FromArgb(228, 228, 231) : Color.FromArgb(31, 41, 55);
            Color muted = dark ? Color.FromArgb(161, 161, 170) : Color.FromArgb(97, 97, 108);
            Graphics graphics = e.Graphics;
            graphics.SmoothingMode = SmoothingMode.AntiAlias;
            graphics.Clear(background);

            int margin = (int)(6 * scale);
            lockBounds = new Rectangle(Width - (int)(22 * scale), 0, (int)(22 * scale), Height);
            ConversationPayload conversation = metrics.activeConversation;
            Color blue = dark ? Color.FromArgb(98, 173, 255) : Color.FromArgb(38, 122, 235);
            Color green = dark ? Color.FromArgb(82, 235, 168) : Color.FromArgb(10, 148, 102);
            Color amber = dark ? Color.FromArgb(251, 191, 36) : Color.FromArgb(161, 98, 7);
            double hitRate = conversation != null ? conversation.cacheHitRate : 0;
            Color cacheColor = conversation == null ? muted : hitRate >= 70 ? green : hitRate >= 35 ?
                amber : Color.FromArgb(238, 88, 88);
            Color status = conversation != null && conversation.runState == "RUN_STATE_RUNNING" ? blue : green;
            using (Brush brush = new SolidBrush(status))
                graphics.FillEllipse(brush, margin, (float)(Height / 2.0 - 3 * scale), (float)(6 * scale), (float)(6 * scale));
            int textLeft = (int)(18 * scale);
            int available = lockBounds.Left - textLeft - (int)(8 * scale);
            {
                int gap = (int)(10 * scale);
                int rowHeight = Height;
                int cacheLeft = textLeft + contextWidth + gap;
                double contextPercent = conversation == null ? 0 : conversation.contextPercent;
                Color contextColor = contextPercent >= 80 ? Color.FromArgb(238, 88, 88) :
                    contextPercent >= 50 ? amber : foreground;
                DrawText(graphics, contextText, new Rectangle(textLeft, 0, contextWidth, rowHeight - (int)(3 * scale)), contextColor);
                DrawText(graphics, cacheText, new Rectangle(cacheLeft, 0, cacheWidth, rowHeight - (int)(3 * scale)), cacheColor);
                using (Brush contextBrush = new SolidBrush(contextPercent >= 50 ? contextColor : blue))
                using (Brush cacheBrush = new SolidBrush(cacheColor))
                {
                    graphics.SmoothingMode = SmoothingMode.None;
                    float barY = rowHeight - (float)(6 * scale);
                    graphics.FillRectangle(contextBrush, textLeft, barY,
                        (float)(contextWidth * Math.Max(0, Math.Min(1, contextPercent / 100))), (float)(2 * scale));
                    graphics.FillRectangle(cacheBrush, cacheLeft, barY,
                        (float)(cacheWidth * Math.Max(0, Math.Min(1, hitRate / 100))), (float)(2 * scale));
                    graphics.SmoothingMode = SmoothingMode.AntiAlias;
                }
                if (quotaWidth > 0) DrawText(graphics, quotaText,
                    new Rectangle(cacheLeft + cacheWidth + gap, 0, quotaWidth, rowHeight - (int)(3 * scale)), muted);
            }
            float lockX = lockBounds.Left + (float)(6 * scale);
            float lockY = Height / 2f - (float)(2 * scale);
            using (Pen pen = new Pen(metrics.hudLocked ? blue : muted, (float)(1.4 * scale)))
            {
                graphics.DrawRectangle(pen, lockX, lockY, (float)(9 * scale), (float)(7 * scale));
                float shift = metrics.hudLocked ? 0 : (float)(3 * scale);
                graphics.DrawArc(pen, lockX + (float)(1.5 * scale) + shift, lockY - (float)(6 * scale),
                    (float)(6 * scale), (float)(8 * scale), 180, 180);
            }
        }

        protected override void OnMouseDown(MouseEventArgs e)
        {
            base.OnMouseDown(e);
            if (e.Button != MouseButtons.Left) return;
            if (lockBounds.Contains(e.Location))
            {
                metrics.hudLocked = !metrics.hudLocked;
                localRevision++;
                Invalidate();
                SaveOffsetAsync();
                return;
            }
            if (metrics.hudLocked) return;
            dragging = true;
            dragOrigin = Cursor.Position;
            dragOffsetX = metrics.offsetX;
            dragOffsetY = metrics.offsetY;
            Capture = true;
        }

        protected override void OnMouseMove(MouseEventArgs e)
        {
            base.OnMouseMove(e);
            if (!dragging) return;
            metrics.offsetX = dragOffsetX + (Cursor.Position.X - dragOrigin.X) / scale;
            metrics.offsetY = dragOffsetY + (Cursor.Position.Y - dragOrigin.Y) / scale;
            localRevision++;
            TrackWindow();
        }

        protected override void OnMouseUp(MouseEventArgs e)
        {
            base.OnMouseUp(e);
            if (!dragging || e.Button != MouseButtons.Left) return;
            dragging = false;
            Capture = false;
            SaveOffsetAsync();
        }

        protected override void OnMouseDoubleClick(MouseEventArgs e)
        {
            base.OnMouseDoubleClick(e);
            if (e.Button != MouseButtons.Left || metrics.hudLocked || lockBounds.Contains(e.Location)) return;
            dragging = false;
            Capture = false;
            metrics.offsetX = 0;
            metrics.offsetY = 0;
            localRevision++;
            TrackWindow();
            SaveOffsetAsync();
        }

        private async void SaveOffsetAsync()
        {
            string body = json.Serialize(new { offsetX = metrics.offsetX, offsetY = metrics.offsetY, hudLocked = metrics.hudLocked });
            pendingSaves++;
            await saveGate.WaitAsync();
            try
            {
                using (StringContent content = new StringContent(body, Encoding.UTF8, "application/json"))
                using (HttpResponseMessage response = await http.PostAsync(new Uri(apiUrl, "/api/hud-offset"), content))
                    response.EnsureSuccessStatusCode();
            }
            catch (HttpRequestException) { }
            catch (TaskCanceledException) { }
            catch (ObjectDisposedException) { }
            finally
            {
                pendingSaves--;
                saveGate.Release();
            }
        }

        protected override void OnFormClosed(FormClosedEventArgs e)
        {
            closing = true;
            pollTimer.Dispose();
            windowTimer.Dispose();
            http.Dispose();
            parent.Dispose();
            textFont.Dispose();
            detailsTip.Dispose();
            base.OnFormClosed(e);
            Application.ExitThread();
        }
    }

    internal static class Program
    {
        [STAThread]
        private static void Main(string[] args)
        {
            Uri apiUrl = null;
            int parentPid = 0;
            for (int index = 0; index + 1 < args.Length; index += 2)
            {
                if (args[index] == "--api-url") Uri.TryCreate(args[index + 1], UriKind.Absolute, out apiUrl);
                if (args[index] == "--parent-pid") Int32.TryParse(args[index + 1], out parentPid);
            }
            if (apiUrl == null || apiUrl.Scheme != "http" || apiUrl.Host != "127.0.0.1" || parentPid <= 0) return;
            Native.SetProcessDpiAwarenessContext(new IntPtr(-4));
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            try
            {
                using (HudForm form = new HudForm(apiUrl, parentPid))
                {
                    form.Start();
                    Application.Run();
                }
            }
            catch (ArgumentException) { }
            catch (InvalidOperationException) { }
            catch (System.ComponentModel.Win32Exception) { }
        }
    }
}

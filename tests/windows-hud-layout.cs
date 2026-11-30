using System;
using System.Diagnostics;
using System.Drawing;
using System.Reflection;
using System.Windows.Forms;

namespace ContextMonitor
{
    internal static class HudLayoutTests
    {
        private const BindingFlags PrivateInstance = BindingFlags.Instance | BindingFlags.NonPublic;

        private static T Field<T>(HudForm form, string name)
        {
            return (T)typeof(HudForm).GetField(name, PrivateInstance).GetValue(form);
        }

        private static void Require(bool condition, string message)
        {
            if (!condition) throw new Exception(message);
        }

        private static int TextWidth(string text, Font font)
        {
            return TextRenderer.MeasureText(text, font, Size.Empty,
                TextFormatFlags.NoPadding | TextFormatFlags.SingleLine).Width;
        }

        private static void CheckLayout(HudForm form, double scale, int maximumWidth, bool compact)
        {
            typeof(HudForm).GetField("compact", PrivateInstance).SetValue(form, compact);
            Size size = (Size)typeof(HudForm).GetMethod("MeasureContent", PrivateInstance).Invoke(form, new object[] { maximumWidth });
            Font font = Field<Font>(form, "textFont");
            int available = size.Width - (int)(18 * scale) - (int)(22 * scale) - (int)(4 * scale);
            int gap = (int)(10 * scale);
            int contextWidth = Field<int>(form, "contextWidth");
            int cacheWidth = Field<int>(form, "cacheWidth");
            int quotaWidth = Field<int>(form, "quotaWidth");
            Require(size.Width <= maximumWidth, "The HUD exceeds its available toolbar space.");
            Require(size.Height == (int)Math.Round(24 * scale), "The HUD must always use one 24px row.");
            Require(Field<string>(form, "cacheText") == "缓存命中率 97.7%", "The cache hit rate label changed.");
            Require(cacheWidth >= TextWidth(Field<string>(form, "cacheText"), font), "The cache hit rate is truncated.");
            Require(contextWidth >= TextWidth(Field<string>(form, "contextText"), font), "The context percentage is truncated.");
            Require(contextWidth + gap + cacheWidth + (quotaWidth > 0 ? gap + quotaWidth : 0) <= available, "Metrics overlap the lock.");
            Require(Field<string>(form, "detailsText").Contains(Field<MetricsPayload>(form, "metrics").activeConversation.modelLabel), "The tooltip must include the full model name.");
            if (compact) Require(quotaWidth == 0, "Compact mode should contain two core metrics.");
            if (!compact && maximumWidth >= 448 * scale) Require(quotaWidth > 0, "Quota should be visible in a normal toolbar.");
        }

        private static void CheckColors(HudForm form)
        {
            MetricsPayload metrics = Field<MetricsPayload>(form, "metrics");
            double[] rates = { 0, 34.9, 35, 49.9, 50, 69.9, 70, 79.9, 80, 100 };
            Color red = Color.FromArgb(238, 88, 88);
            Color amber = Color.FromArgb(251, 191, 36);
            Color green = Color.FromArgb(82, 235, 168);
            foreach (double rate in rates)
            {
                metrics.activeConversation.cacheHitRate = rate;
                metrics.activeConversation.contextPercent = rate;
                form.Size = (Size)typeof(HudForm).GetMethod("MeasureContent", PrivateInstance).Invoke(form, new object[] { 480 });
                using (Bitmap bitmap = new Bitmap(form.Width, form.Height))
                using (Graphics graphics = Graphics.FromImage(bitmap))
                {
                    typeof(HudForm).GetMethod("OnPaint", PrivateInstance).Invoke(form, new object[] { new PaintEventArgs(graphics, form.ClientRectangle) });
                    int cacheLeft = 18 + Field<int>(form, "contextWidth") + 10;
                    Color cacheColor = rate >= 70 ? green : rate >= 35 ? amber : red;
                    if (rate > 0) Require(bitmap.GetPixel(cacheLeft + 1, 18).ToArgb() == cacheColor.ToArgb(), "The cache bar has the wrong severity color at " + rate + ": " + bitmap.GetPixel(cacheLeft + 1, 18) + " expected " + cacheColor + ", height " + form.Height);
                    if (rate >= 50) Require(bitmap.GetPixel(19, 18).ToArgb() == (rate >= 80 ? red : amber).ToArgb(), "The context bar has the wrong severity color.");
                    Require(bitmap.GetPixel(0, 0).ToArgb() == Color.FromArgb(7, 7, 8).ToArgb(), "The HUD surface differs from the host.");
                }
            }
        }

        [STAThread]
        private static void Main()
        {
            MethodInfo surface = typeof(HudForm).GetMethod("SurfaceColor", BindingFlags.Static | BindingFlags.NonPublic);
            foreach (string hex in new string[] { "#070708", "#171717", "#F7F7F8" })
            {
                Color actual = (Color)surface.Invoke(null, new object[] { new LayoutPayload { surfaceColor = hex } });
                Require(actual.ToArgb() == ColorTranslator.FromHtml(hex).ToArgb(), "The HUD background differs from the host surface.");
            }
            string[] models = { "gemini-4-carbon-medium", "Gemini 4 Argon (high)", "Claude Sonnet 5.5 Medium", "gemini-4-carbon-medium-high-reasoning" };
            double[] scales = { 1, 1.25, 1.5, 2 };
            int[] widths = { 220, 268, 448, 548, 648, 868, 1118 };
            using (HudForm form = new HudForm(new Uri("http://127.0.0.1:1/api/hud-metrics"), Process.GetCurrentProcess().Id))
            {
                MetricsPayload metrics = Field<MetricsPayload>(form, "metrics");
                metrics.layout = new LayoutPayload { theme = "dark", surfaceColor = "#070708" };
                metrics.activeConversation = new ConversationPayload
                {
                    contextTokens = 156375, contextLimit = 1048576, contextPercent = 14.9,
                    cacheHitRate = 97.7, uncachedInputTokens = 3520, outputTokens = 388,
                    cumulativeCacheHitRate = 85.2
                };
                metrics.usage = new UsagePayload
                {
                    available = true, groupLabel = "Gemini", selectedModel = "Gemini 4 Carbon Medium",
                    buckets = new QuotaBucketPayload[] {
                        new QuotaBucketPayload { window = "weekly", remainingPercent = 61 },
                        new QuotaBucketPayload { window = "5h", remainingPercent = 83 }
                    }
                };
                foreach (double scale in scales)
                {
                    typeof(HudForm).GetMethod("SetFont", PrivateInstance).Invoke(form, new object[] { scale });
                    foreach (string model in models)
                    {
                        metrics.activeConversation.modelLabel = model;
                        foreach (int width in widths) CheckLayout(form, scale, (int)Math.Round(width * scale), false);
                    }
                    CheckLayout(form, scale, (int)Math.Round(268 * scale), true);
                }
                typeof(HudForm).GetMethod("SetFont", PrivateInstance).Invoke(form, new object[] { 1.0 });
                CheckColors(form);
            }
            Console.WriteLine("112 expanded layouts and 4 compact layouts passed. Single-row sizing, full tooltips, host surface colors and severity colors passed.");
        }
    }
}


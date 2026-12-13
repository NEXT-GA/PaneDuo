using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

public static class PhotoshopReferenceBoard
{
    private const int MaxSide = 30000;
    private const long MaxPixels = 96000000;

    private sealed class Layer
    {
        public string Path, Name;
        public Rectangle Bounds;
    }

    // PSD stores all integers in big-endian byte order.
    private sealed class PsdWriter : BinaryWriter
    {
        public PsdWriter(Stream stream) : base(stream) {}
        public void Tag(string value) { Write(Encoding.ASCII.GetBytes(value)); }
        public void Short(int value) { Write((byte)(value >> 8)); Write((byte)value); }
        public void Int(long value) { Short((int)(value >> 16)); Short((int)value); }
        public long StartSection()
        {
            long start = BaseStream.Position;
            Int(0);
            return start;
        }
        public void EndSection(long start)
        {
            long end = BaseStream.Position;
            BaseStream.Position = start;
            Int(end - start - 4);
            BaseStream.Position = end;
        }
    }

    private static Size Arrange(List<Layer> layers)
    {
        // Pick a compact grid based on the typical image shape, then size
        // each row to its tallest image. Coordinates are in source pixels.
        long totalWidth = 0, totalHeight = 0;
        foreach (Layer layer in layers)
        {
            using (Image image = Image.FromFile(layer.Path))
            {
                if (image.Width > MaxSide || image.Height > MaxSide ||
                    (long)image.Width * image.Height > MaxPixels)
                    throw new InvalidOperationException("REFERENCE_CANVAS_TOO_LARGE");
                layer.Bounds = new Rectangle(Point.Empty, image.Size);
                totalWidth += image.Width;
                totalHeight += image.Height;
            }
        }
        int columns = Math.Min(layers.Count, Math.Max(1,
            (int)Math.Ceiling(Math.Sqrt(layers.Count * 1.5 * totalHeight / totalWidth))));
        int gap = layers.Count == 1 ? 0 : 24;
        int x = 0, y = 0, width = 0, rowHeight = 0;
        for (int i = 0; i < layers.Count; i++)
        {
            Layer layer = layers[i];
            layer.Bounds.Location = new Point(x, y);
            width = Math.Max(width, layer.Bounds.Right);
            rowHeight = Math.Max(rowHeight, layer.Bounds.Height);
            if ((i + 1) % columns == 0 && i + 1 < layers.Count)
            {
                y += rowHeight + gap;
                x = 0;
                rowHeight = 0;
            }
            else x = layer.Bounds.Right + gap;
        }
        int height = y + rowHeight;
        if (width > MaxSide || height > MaxSide || (long)width * height > MaxPixels)
            throw new InvalidOperationException("REFERENCE_CANVAS_TOO_LARGE");
        return new Size(width, height);
    }

    private static void WriteLayer(PsdWriter output, Layer layer)
    {
        Rectangle bounds = layer.Bounds;
        output.Int(bounds.Top); output.Int(bounds.Left);
        output.Int(bounds.Bottom); output.Int(bounds.Right);
        output.Short(4);
        for (int channel = 0; channel < 4; channel++)
        {
            output.Short(channel == 3 ? -1 : channel);
            output.Int((long)bounds.Width * bounds.Height + 2);
        }
        output.Tag("8BIM"); output.Tag("norm");
        output.Write(new byte[] { 255, 0, 8, 0 });
        long extra = output.StartSection();
        output.Int(0); // Layer mask data
        output.Int(0); // Blending ranges
        string fallback = "Reference";
        output.Write((byte)fallback.Length);
        output.Tag(fallback);
        output.Write(new byte[2]); // Pascal name padded to 4 bytes
        output.Tag("8BIM"); output.Tag("luni");
        output.Int(4 + layer.Name.Length * 2);
        output.Int(layer.Name.Length);
        foreach (char c in layer.Name) output.Short(c);
        output.EndSection(extra);
    }

    private static void WritePixels(PsdWriter output, Bitmap bitmap, bool layer)
    {
        var bounds = new Rectangle(Point.Empty, bitmap.Size);
        BitmapData data = bitmap.LockBits(bounds, ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
        try
        {
            byte[] row = new byte[bitmap.Width * 4];
            byte[] channel = new byte[bitmap.Width];
            // PSD stores RGBA planes, while the bitmap stores interleaved BGRA.
            foreach (int offset in new[] { 2, 1, 0, 3 })
            {
                if (layer) output.Short(0); // Raw channel data
                for (int y = 0; y < bitmap.Height; y++)
                {
                    Marshal.Copy(IntPtr.Add(data.Scan0, y * data.Stride), row, 0, row.Length);
                    for (int x = 0; x < channel.Length; x++) channel[x] = row[x * 4 + offset];
                    output.Write(channel);
                }
            }
        }
        finally { bitmap.UnlockBits(data); }
    }

    public static int[] Write(string destination, string[] paths, string[] names)
    {
        var layers = new List<Layer>();
        for (int i = 0; i < paths.Length; i++)
            layers.Add(new Layer { Path = paths[i], Name = names[i] });
        Size size = Arrange(layers);
        using (var composite = new Bitmap(size.Width, size.Height, PixelFormat.Format32bppArgb))
        using (var output = new PsdWriter(new FileStream(destination, FileMode.CreateNew, FileAccess.Write)))
        {
            output.Tag("8BPS"); output.Short(1);
            output.Write(new byte[6]);
            output.Short(4);
            output.Int(size.Height); output.Int(size.Width);
            output.Short(8); output.Short(3); // 8-bit RGB
            output.Int(0); output.Int(0); // Color mode data and image resources
            long maskSection = output.StartSection();
            long layerSection = output.StartSection();
            output.Short(-layers.Count); // Merged image contains a transparency channel
            foreach (Layer layer in layers) WriteLayer(output, layer);
            using (Graphics preview = Graphics.FromImage(composite))
            {
                preview.CompositingMode = CompositingMode.SourceCopy;
                foreach (Layer layer in layers)
                {
                    using (Image source = Image.FromFile(layer.Path))
                    using (var pixels = new Bitmap(source.Width, source.Height, PixelFormat.Format32bppArgb))
                    {
                        using (Graphics surface = Graphics.FromImage(pixels))
                        {
                            surface.CompositingMode = CompositingMode.SourceCopy;
                            surface.DrawImage(source, new Rectangle(Point.Empty, source.Size),
                                0, 0, source.Width, source.Height, GraphicsUnit.Pixel);
                        }
                        WritePixels(output, pixels, true);
                        preview.DrawImage(pixels, layer.Bounds,
                            0, 0, pixels.Width, pixels.Height, GraphicsUnit.Pixel);
                    }
                }
            }
            if ((output.BaseStream.Position - layerSection - 4) % 2 != 0) output.Write((byte)0);
            output.EndSection(layerSection);
            output.Int(0); // Global layer mask
            output.EndSection(maskSection);
            output.Short(0); // Raw composite
            WritePixels(output, composite, false);
        }
        return new[] { size.Width, size.Height };
    }
}

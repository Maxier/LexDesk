using System.Buffers.Binary;
using System.IO.Compression;
using System.Security.Cryptography;

namespace LexDesk.Api.Identity;

internal static class PuzzleImage
{
    internal const int Width = 320, Height = 136, Size = 48;

    internal static (string Background, string Piece) Render(int targetX, int targetY)
    {
        var background = new byte[Width * Height * 4];
        var piece = new byte[Size * Size * 4];
        var sunX = RandomNumberGenerator.GetInt32(22, Width - 22);
        var sunY = RandomNumberGenerator.GetInt32(16, 67);
        var phase = RandomNumberGenerator.GetInt32(1000);
        var hue = RandomNumberGenerator.GetInt32(-12, 13);
        for (var x = 0; x < Width; x++)
        {
            var back = 66 + 15 * Math.Sin(x / 47d + phase) + 8 * Math.Cos(x / 24d);
            var middle = 89 + 15 * Math.Cos(x / 61d - phase);
            var front = 115 + 12 * Math.Sin(x / 37d + phase);
            for (var y = 0; y < Height; y++)
            {
                var grain = (int)(3 * Math.Sin(x / 11d + y / 3d + phase));
                var (r, g, b) = y >= front ? (43, 99, 134) : y >= middle ? (76, 138, 162) :
                    y >= back ? (125, 168, 191) : (x - sunX) * (x - sunX) + (y - sunY) * (y - sunY) < 225
                    ? (251, 225, 177) : (135 + y / 2, 186 + y / 4, 227);
                var offset = (y * Width + x) * 4;
                var pixel = background.AsSpan(offset, 4);
                pixel[0] = (byte)Math.Clamp(r + hue + grain, 0, 255);
                pixel[1] = (byte)(g + grain);
                pixel[2] = (byte)(b + grain);
                pixel[3] = 255;
                var dx = x - targetX;
                var dy = y - targetY;
                if (!InPiece(dx, dy)) continue;
                var fragment = piece.AsSpan((dy * Size + dx) * 4, 4);
                pixel.CopyTo(fragment);
                var edge = !InPiece(dx - 1, dy) || !InPiece(dx + 1, dy) ||
                           !InPiece(dx, dy - 1) || !InPiece(dx, dy + 1);
                for (var c = 0; c < 3; c++)
                {
                    pixel[c] = edge ? (byte)223 : (byte)(pixel[c] * .51 + 12);
                    if (edge) fragment[c] = 245;
                }
            }
        }
        return (Png(background, Width, Height), Png(piece, Size, Size));
    }

    private static bool InPiece(int x, int y)
    {
        if (x < 0 || y < 0 || x >= Size || y >= Size) return false;
        var body = x is >= 2 and <= 39 && y is >= 8 and <= 45;
        var topTab = (x - 21) * (x - 21) + (y - 8) * (y - 8) <= 49;
        var sideTab = (x - 39) * (x - 39) + (y - 27) * (y - 27) <= 49;
        var notch = x * x + (y - 27) * (y - 27) <= 49;
        return (body || topTab || sideTab) && !notch;
    }

    // Fixed-format RGBA PNG for the two small, generated images. Works in Linux containers too.
    private static string Png(byte[] pixels, int width, int height)
    {
        using var file = new MemoryStream();
        file.Write(new byte[] { 137, 80, 78, 71, 13, 10, 26, 10 });
        Span<byte> header = stackalloc byte[13];
        header.Clear();
        BinaryPrimitives.WriteInt32BigEndian(header, width);
        BinaryPrimitives.WriteInt32BigEndian(header[4..], height);
        header[8] = 8;
        header[9] = 6;
        WriteChunk(file, "IHDR"u8, header);
        using var data = new MemoryStream();
        using (var zip = new ZLibStream(data, CompressionLevel.Fastest, leaveOpen: true))
            for (var row = 0; row < height; row++)
            {
                zip.WriteByte(0);
                zip.Write(pixels, row * width * 4, width * 4);
            }
        WriteChunk(file, "IDAT"u8, data.ToArray());
        WriteChunk(file, "IEND"u8, []);
        return "data:image/png;base64," + Convert.ToBase64String(file.ToArray());
    }

    private static void WriteChunk(Stream file, ReadOnlySpan<byte> type, ReadOnlySpan<byte> data)
    {
        Span<byte> number = stackalloc byte[4];
        BinaryPrimitives.WriteInt32BigEndian(number, data.Length);
        file.Write(number);
        file.Write(type);
        file.Write(data);
        var crc = UpdateCrc(uint.MaxValue, type);
        BinaryPrimitives.WriteUInt32BigEndian(number, ~UpdateCrc(crc, data));
        file.Write(number);
    }

    private static uint UpdateCrc(uint crc, ReadOnlySpan<byte> bytes)
    {
        foreach (var value in bytes)
        {
            crc ^= value;
            for (var bit = 0; bit < 8; bit++)
                crc = (crc & 1) == 0 ? crc >> 1 : (crc >> 1) ^ 0xedb88320u;
        }
        return crc;
    }
}

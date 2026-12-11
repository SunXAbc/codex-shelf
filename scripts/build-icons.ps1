$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$root = Split-Path -Parent $PSScriptRoot
$folder = Join-Path $root 'public\icons'
[System.IO.Directory]::CreateDirectory($folder) | Out-Null
$sizes = 16,20,24,32,40,48,64,128,192,256,512
$frames = @{}
foreach ($size in $sizes) {
    $bitmap = [System.Drawing.Bitmap]::new($size,$size,[System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($bitmap)
    try {
        $g.Clear([System.Drawing.Color]::Transparent)
        $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
        $shape = [System.Drawing.Drawing2D.GraphicsPath]::new()
        $d = [single]($size * 0.43)
        $edge = [single]($size - 1)
        $shape.AddArc(0,0,$d,$d,180,90)
        $shape.AddArc(($edge-$d),0,$d,$d,270,90)
        $shape.AddArc(($edge-$d),($edge-$d),$d,$d,0,90)
        $shape.AddArc(0,($edge-$d),$d,$d,90,90)
        $shape.CloseFigure()
        $blue = [System.Drawing.SolidBrush]::new([System.Drawing.ColorTranslator]::FromHtml('#3568df'))
        $g.FillPath($blue,$shape)
        # Draw glyph separately on the native pixel grid: never upscale a 16px raster.
        $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::None
        $white = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::White)
        $x = [int][Math]::Round($size * .25)
        $top = [int][Math]::Round($size * .3125)
        $bottom = [int][Math]::Round($size * .5625)
        $height = [int][Math]::Max(2,[Math]::Round($size * .125))
        $g.FillRectangle($white,$x,$top,[int][Math]::Round($size*.50),$height)
        $g.FillRectangle($white,$x,$bottom,[int][Math]::Round($size*.3125),$height)
        $g.FillRectangle($white,[int][Math]::Round($size*.6875),$bottom,[int][Math]::Max(2,[Math]::Round($size*.125)),$height)
        $stream = [System.IO.MemoryStream]::new()
        $bitmap.Save($stream,[System.Drawing.Imaging.ImageFormat]::Png)
        $bytes = $stream.ToArray()
        [System.IO.File]::WriteAllBytes((Join-Path $folder ('icon-'+$size+'.png')),$bytes)
        $frames[$size] = $bytes
        $stream.Dispose(); $white.Dispose(); $blue.Dispose(); $shape.Dispose()
    } finally { $g.Dispose(); $bitmap.Dispose() }
}
$icoSizes = 16,20,24,32,40,48,64,128,256
$out = [System.IO.MemoryStream]::new()
$writer = [System.IO.BinaryWriter]::new($out)
$writer.Write([uint16]0); $writer.Write([uint16]1); $writer.Write([uint16]$icoSizes.Count)
$offset = 6 + 16 * $icoSizes.Count
foreach ($size in $icoSizes) {
    $dimension = if ($size -eq 256) { 0 } else { $size }
    $writer.Write([byte]$dimension); $writer.Write([byte]$dimension)
    $writer.Write([byte]0); $writer.Write([byte]0)
    $writer.Write([uint16]1); $writer.Write([uint16]32)
    $writer.Write([uint32]$frames[$size].Length); $writer.Write([uint32]$offset)
    $offset += $frames[$size].Length
}
foreach ($size in $icoSizes) { $writer.Write([byte[]]$frames[$size]) }
$writer.Flush()
[System.IO.File]::WriteAllBytes((Join-Path $root 'public\favicon.ico'),$out.ToArray())
$writer.Dispose(); $out.Dispose()
Write-Output ('Built native icon sizes: ' + ($sizes -join ', '))

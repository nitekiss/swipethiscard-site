import CoreGraphics; import CoreText; import ImageIO; import Foundation; import UniformTypeIdentifiers
let INK = "#0D1B2A", BLUE = "#0072B2", AMBER = "#E69F00", WHITE = "#FFFFFF"
func rgb(_ h: String) -> CGColor { let v = Int(h.dropFirst(), radix: 16)!; return CGColor(srgbRed: CGFloat((v>>16)&255)/255, green: CGFloat((v>>8)&255)/255, blue: CGFloat(v&255)/255, alpha: 1) }
// Card geometry measured from the shipped AppIcon-1024.png (D-154), 1024 space.
struct Card { let cx: Double, cy: Double, rot: Double, s: Double }
let back = Card(cx: 602.5, cy: 438.25, rot: 16, s: 0.9286), front = Card(cx: 433, cy: 593, rot: -10, s: 1)
let CW = 560.0, CH = 352.0, CR = 52.0, chip = (x: -224.0, y: -112.0, w: 112.0, h: 80.0, r: 14.0)
func f(_ d: Double) -> String { var s = String(format: "%.2f", d); while s.hasSuffix("0") { s.removeLast() }; if s.hasSuffix(".") { s.removeLast() }; return s == "-0" ? "0" : s }
// bbox of a card (rounded corners)
func bbox(_ c: Card) -> (Double,Double,Double,Double) { let a = c.rot * .pi/180; var xs=[Double](), ys=[Double]()
  for (sx,sy) in [(-1.0,-1.0),(1,-1),(1,1),(-1,1)] { let lx = sx*(CW/2-CR)*c.s, ly = sy*(CH/2-CR)*c.s
    let x = c.cx + lx*cos(a) - ly*sin(a), y = c.cy + lx*sin(a) + ly*cos(a); xs += [x-CR*c.s, x+CR*c.s]; ys += [y-CR*c.s, y+CR*c.s] }
  return (xs.min()!, ys.min()!, xs.max()!, ys.max()!) }
let b1 = bbox(back), b2 = bbox(front)
let SX0 = min(b1.0,b2.0), SY0 = min(b1.1,b2.1), SX1 = max(b1.2,b2.2), SY1 = max(b1.3,b2.3)
print("symbol bbox", SX0, SY0, SX1, SY1, "w", SX1-SX0, "h", SY1-SY0)
func cardSVG(_ c: Card, _ fill: String, chipFill: String) -> String {
  "<g transform=\"translate(\(f(c.cx)) \(f(c.cy))) rotate(\(f(c.rot)))\(c.s == 1 ? "" : " scale(\(String(format: "%.4f", c.s)))")\"><rect x=\"\(f(-CW/2))\" y=\"\(f(-CH/2))\" width=\"\(f(CW))\" height=\"\(f(CH))\" rx=\"\(f(CR))\" fill=\"\(fill)\"/><rect x=\"\(f(chip.x))\" y=\"\(f(chip.y))\" width=\"\(f(chip.w))\" height=\"\(f(chip.h))\" rx=\"\(f(chip.r))\" fill=\"\(chipFill)\"/></g>" }
let cardsSVG = cardSVG(back, AMBER, chipFill: INK) + cardSVG(front, BLUE, chipFill: INK)
// ---------- wordmark: Archivo Bold, tracking -0.03em (the site's .brand span) ----------
let fd = CTFontManagerCreateFontDescriptorsFromData(try! Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1])) as CFData) as! [CTFontDescriptor]
let SIZE = 100.0
let wghtTag = 0x77676874
let desc = CTFontDescriptorCreateCopyWithAttributes(fd[0], [kCTFontVariationAttribute: [wghtTag: 700]] as CFDictionary)
let font = CTFontCreateWithFontDescriptor(desc, SIZE, nil)
let capH = Double(CTFontGetCapHeight(font))
let astr = NSAttributedString(string: "SwipeThisCard", attributes: [kCTFontAttributeName as NSAttributedString.Key: font, kCTKernAttributeName as NSAttributedString.Key: -0.03*SIZE])
let line = CTLineCreateWithAttributedString(astr)
let textPath = CGMutablePath()
for run in CTLineGetGlyphRuns(line) as! [CTRun] { let n = CTRunGetGlyphCount(run)
  var glyphs = [CGGlyph](repeating: 0, count: n), pos = [CGPoint](repeating: .zero, count: n)
  CTRunGetGlyphs(run, CFRange(location: 0, length: n), &glyphs); CTRunGetPositions(run, CFRange(location: 0, length: n), &pos)
  for i in 0..<n { if let p = CTFontCreatePathForGlyph(font, glyphs[i], nil) { var t = CGAffineTransform(a: 1, b: 0, c: 0, d: -1, tx: pos[i].x, ty: 0); textPath.addPath(p, transform: t) } } }
let tb = textPath.boundingBoxOfPath
print("text bbox", tb, "capH", capH)
// lockup layout (font units at SIZE 100): symbol height = 2 x cap height (close to the site nav), centred on the cap band; gap = 0.5 x cap height
let symH = 2.0*capH, symScale = symH/(SY1-SY0), symW = (SX1-SX0)*symScale
let gap = 0.5*capH
let textX = symW + gap - Double(tb.minX)
let capMid = -capH/2 // baseline at 0, y down
let symY = capMid - symH/2
let top = min(symY, Double(tb.minY)), bottom = max(symY+symH, Double(tb.maxY))
let LW = textX + Double(tb.maxX), LH = bottom - top
func pathD(_ p: CGPath, dx: Double, dy: Double) -> String { var d = ""
  p.applyWithBlock { e in let pts = e.pointee.points; func P(_ i: Int) -> String { "\(f(Double(pts[i].x)+dx)) \(f(Double(pts[i].y)+dy))" }
    switch e.pointee.type { case .moveToPoint: d += "M\(P(0))"; case .addLineToPoint: d += "L\(P(0))"; case .addQuadCurveToPoint: d += "Q\(P(0)) \(P(1))"; case .addCurveToPoint: d += "C\(P(0)) \(P(1)) \(P(2))"; case .closeSubpath: d += "Z"; @unknown default: break } }
  return d }
let textD = pathD(textPath, dx: textX, dy: -top)
func lockup(_ textFill: String) -> String {
  """
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 \(f(LW)) \(f(LH))" role="img" aria-labelledby="title">
    <title id="title">SwipeThisCard</title>
    <g transform="translate(0 \(f(symY-top))) scale(\(String(format: "%.5f", symScale))) translate(\(f(-SX0)) \(f(-SY0)))">\(cardsSVG)</g>
    <path fill="\(textFill)" d="\(textD)"/>
  </svg>

  """ }
print("lockup", LW, LH, "aspect", LW/LH)
let out = CommandLine.arguments[2] // run: swift brand/make-brand.swift fonts/archivo-latin.woff2 <out-dir>
func w(_ name: String, _ s: String) { try! s.write(toFile: out + "/" + name, atomically: true, encoding: .utf8) }
w("swipethiscard-lockup-light.svg", lockup(INK))
w("swipethiscard-lockup-dark.svg", lockup(WHITE))
w("swipethiscard-symbol.svg", """
<svg xmlns="http://www.w3.org/2000/svg" viewBox="\(f(SX0)) \(f(SY0)) \(f(SX1-SX0)) \(f(SY1-SY0))" role="img" aria-labelledby="title">
  <title id="title">SwipeThisCard</title>
  \(cardsSVG)
</svg>

""")
w("swipethiscard-app-icon.svg", """
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" role="img" aria-labelledby="title">
  <title id="title">SwipeThisCard</title>
  <rect width="1024" height="1024" fill="\(INK)"/>
  \(cardsSVG)
</svg>

""")
let TILE_R = 225.0
w("favicon.svg", """
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><rect width="1024" height="1024" rx="\(f(TILE_R))" fill="\(INK)"/>\(cardsSVG)</svg>

""")
print("symbol aspect", (SX1-SX0)/(SY1-SY0))
// ---------- PNGs, painted with Core Graphics from the same numbers ----------
func png(_ name: String, px: Int, rounded: Bool) {
  let ctx = CGContext(data: nil, width: px, height: px, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: (rounded ? CGImageAlphaInfo.premultipliedLast : CGImageAlphaInfo.noneSkipLast).rawValue)!
  ctx.interpolationQuality = .high; ctx.setShouldAntialias(true)
  let k = Double(px)/1024
  ctx.translateBy(x: 0, y: CGFloat(px)); ctx.scaleBy(x: CGFloat(k), y: CGFloat(-k)) // SVG y-down space, 1024 units
  ctx.setFillColor(rgb(INK))
  if rounded { ctx.addPath(CGPath(roundedRect: CGRect(x: 0, y: 0, width: 1024, height: 1024), cornerWidth: TILE_R, cornerHeight: TILE_R, transform: nil)); ctx.fillPath() } else { ctx.fill(CGRect(x: 0, y: 0, width: 1024, height: 1024)) }
  for (c, col) in [(back, AMBER), (front, BLUE)] { ctx.saveGState(); ctx.translateBy(x: c.cx, y: c.cy); ctx.rotate(by: c.rot * .pi/180); ctx.scaleBy(x: c.s, y: c.s)
    ctx.setFillColor(rgb(col)); ctx.addPath(CGPath(roundedRect: CGRect(x: -CW/2, y: -CH/2, width: CW, height: CH), cornerWidth: CR, cornerHeight: CR, transform: nil)); ctx.fillPath()
    ctx.setFillColor(rgb(INK)); ctx.addPath(CGPath(roundedRect: CGRect(x: chip.x, y: chip.y, width: chip.w, height: chip.h), cornerWidth: chip.r, cornerHeight: chip.r, transform: nil)); ctx.fillPath()
    ctx.restoreGState() }
  let img = ctx.makeImage()!
  let dest = CGImageDestinationCreateWithURL(URL(fileURLWithPath: out + "/" + name) as CFURL, UTType.png.identifier as CFString, 1, nil)!
  CGImageDestinationAddImage(dest, img, nil); CGImageDestinationFinalize(dest) }
png("favicon-32.png", px: 32, rounded: true)
png("apple-touch-icon.png", px: 180, rounded: false)

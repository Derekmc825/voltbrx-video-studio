// Face re-anchor for clip hand-offs: blends the face from the run's ORIGINAL start image onto the last frame of the
// previous clip, aligned on eyes + mouth (Apple Vision landmarks), colour-matched and feathered. The body, pose and
// background stay from the last frame. Runs on this Mac only; no downloads.
// Usage: faceanchor <original.(png|jpg|webp)> <lastframe.png> <out.png>   Prints "ok ..." or "skipped: reason".
import AppKit
import CoreImage
import Foundation
import Vision

func load(_ path: String) -> CGImage? {
  guard let src = CGImageSourceCreateWithURL(URL(fileURLWithPath: path) as CFURL, nil) else { return nil }
  return CGImageSourceCreateImageAtIndex(src, 0, nil)
}
func write(_ image: CGImage, _ path: String) {
  let rep = NSBitmapImageRep(cgImage: image)
  try? rep.representation(using: .png, properties: [:])?.write(to: URL(fileURLWithPath: path))
}
struct Face { let leftEye: CGPoint, rightEye: CGPoint, mouth: CGPoint, yaw: CGFloat, box: CGRect }
func centroid(_ pts: [CGPoint]) -> CGPoint {
  let n = CGFloat(max(pts.count, 1))
  return CGPoint(x: pts.reduce(0) { $0 + $1.x } / n, y: pts.reduce(0) { $0 + $1.y } / n)
}
func detect(_ img: CGImage) -> Face? {
  let req = VNDetectFaceLandmarksRequest()
  try? VNImageRequestHandler(cgImage: img, options: [:]).perform([req])
  let size = CGSize(width: img.width, height: img.height)
  // largest face in the picture
  guard let f = (req.results ?? []).max(by: { $0.boundingBox.width < $1.boundingBox.width }),
        let lm = f.landmarks, let le = lm.leftEye, let re = lm.rightEye, let lips = lm.outerLips else { return nil }
  let box = VNImageRectForNormalizedRect(f.boundingBox, img.width, img.height)
  return Face(leftEye: centroid(le.pointsInImage(imageSize: size)), rightEye: centroid(re.pointsInImage(imageSize: size)),
              mouth: centroid(lips.pointsInImage(imageSize: size)), yaw: CGFloat(truncating: f.yaw ?? 0), box: box)
}
func dist(_ a: CGPoint, _ b: CGPoint) -> CGFloat { hypot(a.x - b.x, a.y - b.y) }

let a = CommandLine.arguments
guard a.count == 4, let refCG = load(a[1]), let tgtCG = load(a[2]) else { print("skipped: could not read images"); exit(2) }
func bail(_ why: String) -> Never { write(tgtCG, a[3]); print("skipped: \(why)"); exit(0) }
guard let rf = detect(refCG) else { bail("no face found in the original image") }
guard let tf = detect(tgtCG) else { bail("no face found in the last frame (turned away?)") }
if abs(rf.yaw) > 0.6 { bail("head turned too far in the reference frame") }
if abs(tf.yaw) > 0.6 { bail("head turned too far in the last frame (yaw \(tf.yaw))") }

// Similarity transform (scale + rotation + shift) taking the original's eyes + mouth onto the last frame's.
let src = [rf.leftEye, rf.rightEye, rf.mouth], dst = [tf.leftEye, tf.rightEye, tf.mouth]
let sc = centroid(src), dc = centroid(dst)
var sxx: CGFloat = 0, sxy: CGFloat = 0, norm: CGFloat = 0
for i in 0..<3 {
  let p = CGPoint(x: src[i].x - sc.x, y: src[i].y - sc.y), q = CGPoint(x: dst[i].x - dc.x, y: dst[i].y - dc.y)
  sxx += p.x * q.x + p.y * q.y; sxy += p.x * q.y - p.y * q.x; norm += p.x * p.x + p.y * p.y
}
let angle = atan2(sxy, sxx), scale = hypot(sxx, sxy) / max(norm, 1e-6)
if scale > 3 || scale < 0.05 { bail("faces differ too much in size") }
var t = CGAffineTransform(translationX: dc.x, y: dc.y).rotated(by: angle).scaledBy(x: scale, y: scale).translatedBy(x: -sc.x, y: -sc.y)

let ctx = CIContext()
let tgt = CIImage(cgImage: tgtCG), extent = tgt.extent
var ref = CIImage(cgImage: refCG).transformed(by: t)

// Inner-face region on the last frame (brows to chin, not the hair), used for the mask and the colour match.
let eyesMid = CGPoint(x: (tf.leftEye.x + tf.rightEye.x) / 2, y: (tf.leftEye.y + tf.rightEye.y) / 2)
let eyeDist = dist(tf.leftEye, tf.rightEye), drop = dist(eyesMid, tf.mouth)
let center = CGPoint(x: eyesMid.x * 0.5 + tf.mouth.x * 0.5, y: eyesMid.y * 0.5 + tf.mouth.y * 0.5)
let rx = eyeDist * 1.0, ry = drop * 1.45
let roll = atan2(tf.rightEye.y - tf.leftEye.y, tf.rightEye.x - tf.leftEye.x)

// Colour match: scale the original face's average colour to the last frame's (lighting differs clip to clip).
func average(_ img: CIImage, _ rect: CGRect) -> [CGFloat] {
  let f = CIFilter(name: "CIAreaAverage", parameters: [kCIInputImageKey: img, kCIInputExtentKey: CIVector(cgRect: rect)])!
  var px = [UInt8](repeating: 0, count: 4)
  ctx.render(f.outputImage!, toBitmap: &px, rowBytes: 4, bounds: CGRect(x: 0, y: 0, width: 1, height: 1), format: .RGBA8, colorSpace: CGColorSpaceCreateDeviceRGB())
  return px.prefix(3).map { CGFloat($0) / 255 }
}
let core = CGRect(x: center.x - rx * 0.6, y: center.y - ry * 0.6, width: rx * 1.2, height: ry * 1.2).intersection(extent)
let ra = average(ref, core), ta = average(tgt, core)
let gain = (0..<3).map { min(1.5, max(0.65, ta[$0] / max(ra[$0], 0.02))) }
ref = ref.applyingFilter("CIColorMatrix", parameters: [
  "inputRVector": CIVector(x: gain[0], y: 0, z: 0, w: 0), "inputGVector": CIVector(x: 0, y: gain[1], z: 0, w: 0),
  "inputBVector": CIVector(x: 0, y: 0, z: gain[2], w: 0)])

// Feathered ellipse mask.
let w = Int(extent.width), h = Int(extent.height)
let g = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue)!
g.setFillColor(gray: 0, alpha: 1); g.fill(CGRect(x: 0, y: 0, width: w, height: h))
g.translateBy(x: center.x, y: center.y); g.rotate(by: roll)
g.setFillColor(gray: 1, alpha: 1); g.fillEllipse(in: CGRect(x: -rx, y: -ry, width: rx * 2, height: ry * 2))
let mask = CIImage(cgImage: g.makeImage()!).clampedToExtent().applyingGaussianBlur(sigma: Double(eyeDist) * 0.22).cropped(to: extent)

let out = ref.cropped(to: extent).applyingFilter("CIBlendWithMask", parameters: [kCIInputBackgroundImageKey: tgt, kCIInputMaskImageKey: mask])
guard let cg = ctx.createCGImage(out, from: extent) else { bail("could not render") }
write(cg, a[3])
print(String(format: "ok scale %.2f angle %.1f gain %.2f %.2f %.2f", scale, angle * 180 / .pi, gain[0], gain[1], gain[2]))

// Attire mask: white where the picture may be repainted (her clothed body), black where the original pixels must stay
// (her face and head, the background). Apple Vision, on this Mac only.
// Usage: attiremask <image> <mask.png> <full|top|bottom>   Prints "ok <width> <height> <coverage 0-1>" or "skipped: reason".
import AppKit
import CoreImage
import Foundation
import Vision

let a = CommandLine.arguments
guard a.count == 4, let src = CGImageSourceCreateWithURL(URL(fileURLWithPath: a[1]) as CFURL, nil),
      let cg = CGImageSourceCreateImageAtIndex(src, 0, nil) else { print("skipped: could not read the image"); exit(2) }
let W = CGFloat(cg.width), H = CGFloat(cg.height), region = a[3]
let handler = VNImageRequestHandler(cgImage: cg, options: [:])
let seg = VNGeneratePersonSegmentationRequest(); seg.qualityLevel = .accurate; seg.outputPixelFormat = kCVPixelFormatType_OneComponent8
let faces = VNDetectFaceRectanglesRequest(), pose = VNDetectHumanBodyPoseRequest()
try? handler.perform([seg, faces, pose])
guard let buf = seg.results?.first?.pixelBuffer else { print("skipped: no person found"); exit(0) }
guard let f = (faces.results ?? []).max(by: { $0.boundingBox.width < $1.boundingBox.width }) else { print("skipped: no face found"); exit(0) }
let face = VNImageRectForNormalizedRect(f.boundingBox, Int(W), Int(H)) // origin bottom-left, like Core Image

let extent = CGRect(x: 0, y: 0, width: W, height: H)
var person = CIImage(cvPixelBuffer: buf)
person = person.transformed(by: CGAffineTransform(scaleX: W / person.extent.width, y: H / person.extent.height))
// Grow the body mask a little so clothing edges are inside it, then soften the edge.
person = person.applyingFilter("CIMorphologyMaximum", parameters: ["inputRadius": Double(H) * 0.012]).clampedToExtent()
  .applyingGaussianBlur(sigma: Double(H) * 0.004).cropped(to: extent)

// Hip line from the body pose (fallback: 45% up from the bottom of the picture).
var hipY = H * 0.45
if let o = pose.results?.first, let l = try? o.recognizedPoint(.leftHip), let r = try? o.recognizedPoint(.rightHip), l.confidence > 0.2, r.confidence > 0.2 {
  hipY = (l.location.y + r.location.y) / 2 * H
}
let g = CGContext(data: nil, width: Int(W), height: Int(H), bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue)!
g.setFillColor(gray: 0, alpha: 1); g.fill(extent)
g.setFillColor(gray: 1, alpha: 1)
let chin = face.minY - face.height * 0.15
switch region {
case "top": g.fill(CGRect(x: 0, y: hipY - H * 0.02, width: W, height: max(0, chin - (hipY - H * 0.02))))
case "bottom": g.fill(CGRect(x: 0, y: 0, width: W, height: hipY + H * 0.07))
default: g.fill(CGRect(x: 0, y: 0, width: W, height: max(0, chin)))
}
// Her head (face, ears, hair around it) is never repainted.
g.setFillColor(gray: 0, alpha: 1)
g.fillEllipse(in: CGRect(x: face.midX - face.width * 0.85, y: face.minY - face.height * 0.12, width: face.width * 1.7, height: face.height * 1.75))
let band = CIImage(cgImage: g.makeImage()!).clampedToExtent().applyingGaussianBlur(sigma: Double(H) * 0.006).cropped(to: extent)
let tight = person.applyingFilter("CIMultiplyCompositing", parameters: [kCIInputBackgroundImageKey: band])
// Wider version for the repaint itself: a new outfit can move her arms/hands (e.g. out of pockets) past her old outline,
// and anything outside the mask gets the original background pasted back (arms cut off, 12-05). Grown here rather than
// on the GPU so the head stays cut out (a GPU grow ate into her face, 12-05).
let wide = person.applyingFilter("CIMorphologyMaximum", parameters: ["inputRadius": Double(H) * 0.036]).clampedToExtent()
  .applyingGaussianBlur(sigma: Double(H) * 0.004).cropped(to: extent)
  .applyingFilter("CIMultiplyCompositing", parameters: [kCIInputBackgroundImageKey: band])
// Red = tight mask (old clothes, blurred before the repaint), green = wide mask (repainted). Blue unused.
func channel(_ i: CIImage, r: CGFloat, g: CGFloat) -> CIImage {
  i.applyingFilter("CIColorMatrix", parameters: ["inputRVector": CIVector(x: r, y: 0, z: 0, w: 0), "inputGVector": CIVector(x: g, y: 0, z: 0, w: 0),
    "inputBVector": CIVector(x: 0, y: 0, z: 0, w: 0), "inputAVector": CIVector(x: 0, y: 0, z: 0, w: 1)])
}
let mask = channel(tight, r: 1, g: 0).applyingFilter("CIAdditionCompositing", parameters: [kCIInputBackgroundImageKey: channel(wide, r: 0, g: 1)]).cropped(to: extent)

let ctx = CIContext()
guard let out = ctx.createCGImage(mask, from: extent) else { print("skipped: could not render"); exit(0) }
try? NSBitmapImageRep(cgImage: out).representation(using: .png, properties: [:])?.write(to: URL(fileURLWithPath: a[2]))
var px = [UInt8](repeating: 0, count: 4)
let avg = CIFilter(name: "CIAreaAverage", parameters: [kCIInputImageKey: tight, kCIInputExtentKey: CIVector(cgRect: extent)])!.outputImage!
ctx.render(avg, toBitmap: &px, rowBytes: 4, bounds: CGRect(x: 0, y: 0, width: 1, height: 1), format: .RGBA8, colorSpace: CGColorSpaceCreateDeviceRGB())
print(String(format: "ok %d %d %.3f", Int(W), Int(H), Double(px[0]) / 255))

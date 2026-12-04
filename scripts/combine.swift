// Joins MP4 clips end to end into one H.264 MP4 using macOS AVFoundation (no ffmpeg needed).
// Usage: combine <out.mp4> <clip1.mp4> <clip2.mp4> ...   Compiled on first use by app/api/combine/route.ts.
import AVFoundation
import Foundation

let args = CommandLine.arguments
guard args.count >= 3 else { fputs("usage: combine out.mp4 in1.mp4 [in2.mp4 ...]\n", stderr); exit(2) }
let outURL = URL(fileURLWithPath: args[1])
let comp = AVMutableComposition()
guard let track = comp.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid) else { exit(3) }
var cursor = CMTime.zero
var size = CGSize.zero
var transform = CGAffineTransform.identity
for path in args.dropFirst(2) {
  let asset = AVURLAsset(url: URL(fileURLWithPath: path))
  guard let v = asset.tracks(withMediaType: .video).first else { fputs("no video track: \(path)\n", stderr); exit(4) }
  let range = CMTimeRange(start: .zero, duration: v.timeRange.duration)
  do { try track.insertTimeRange(range, of: v, at: cursor) } catch { fputs("insert failed: \(error)\n", stderr); exit(5) }
  if size == .zero { size = v.naturalSize; transform = v.preferredTransform }
  cursor = CMTimeAdd(cursor, range.duration)
}
track.preferredTransform = transform
try? FileManager.default.removeItem(at: outURL)
guard let export = AVAssetExportSession(asset: comp, presetName: AVAssetExportPresetHighestQuality) else { exit(6) }
export.outputURL = outURL
export.outputFileType = .mp4
export.shouldOptimizeForNetworkUse = true
let done = DispatchSemaphore(value: 0)
export.exportAsynchronously { done.signal() }
done.wait()
if export.status != .completed { fputs("export failed: \(String(describing: export.error))\n", stderr); exit(7) }
print(String(format: "ok %.2f s %.0fx%.0f", CMTimeGetSeconds(cursor), size.width, size.height))

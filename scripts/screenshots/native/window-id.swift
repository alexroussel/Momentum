// Prints the CGWindowID of the largest on-screen window owned by the given process name, for
// `screencapture -l` (scripts/screenshots/native/run.sh).
import CoreGraphics
import Foundation

let owner = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "momentum"
let options: CGWindowListOption = [.optionOnScreenOnly, .excludeDesktopElements]
let windows = (CGWindowListCopyWindowInfo(options, kCGNullWindowID) as? [[String: Any]]) ?? []
var best: (id: Int, area: Double)?
for w in windows {
  guard let name = w[kCGWindowOwnerName as String] as? String,
    name.lowercased() == owner.lowercased(),
    (w[kCGWindowLayer as String] as? Int) == 0,
    let id = w[kCGWindowNumber as String] as? Int,
    let bounds = w[kCGWindowBounds as String] as? [String: Double]
  else { continue }
  let area = (bounds["Width"] ?? 0) * (bounds["Height"] ?? 0)
  if best == nil || area > best!.area { best = (id, area) }
}
guard let found = best else {
  FileHandle.standardError.write("No window owned by \(owner)\n".data(using: .utf8)!)
  exit(1)
}
print(found.id)

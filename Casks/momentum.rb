cask "momentum" do
  version "1.0.1"
  sha256 "46589d0da6fcca739cf1b2666adfccffec7e86bf239656a637f65690808afd85"

  url "https://github.com/alexroussel/Momentum/releases/download/v#{version}/Momentum_#{version}_universal.dmg",
      verified: "github.com/alexroussel/Momentum/"
  name "Momentum"
  desc "Local-first focus timer with a calendar, site and app blocking, and reports"
  homepage "https://alexroussel.github.io/Momentum/"

  livecheck do
    url :url
    strategy :github_latest
  end

  auto_updates true
  depends_on macos: :big_sur

  app "Momentum.app"
  binary "#{appdir}/Momentum.app/Contents/MacOS/momentum"

  uninstall quit: "app.momentum.desktop"

  zap trash: [
    "~/Library/Application Support/app.momentum.desktop",
    "~/Library/Caches/app.momentum.desktop",
    "~/Library/LaunchAgents/Momentum.plist",
    "~/Library/Logs/app.momentum.desktop",
    "~/Library/Preferences/app.momentum.desktop.plist",
    "~/Library/Saved Application State/app.momentum.desktop.savedState",
    "~/Library/WebKit/app.momentum.desktop",
  ]

  caveats <<~EOS
    Momentum is not notarized by Apple yet, so macOS blocks its first launch.
    To allow it, open Momentum once, then click "Open Anyway" in
      System Settings > Privacy & Security
    or run:
      xattr -dr com.apple.quarantine "#{appdir}/Momentum.app"
  EOS
end

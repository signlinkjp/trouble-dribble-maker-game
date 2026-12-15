#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
command -v xcodebuild >/dev/null || { echo 'macOS + Xcode required'; exit 2; }
: "${TEAM_ID:?Set actual Apple Developer Team ID}"
: "${BUNDLE_ID:?Set registered App Store Connect bundle ID}"
: "${BUILD_NUMBER:?Set a build number greater than any uploaded build for this version}"
[[ "$TEAM_ID" =~ ^[A-Z0-9]{10}$ && "$BUNDLE_ID" =~ ^[A-Za-z0-9][A-Za-z0-9.-]+$ && "$BUNDLE_ID" != com.example.* && "$BUILD_NUMBER" =~ ^[1-9][0-9]*$ ]] || { echo 'Invalid or placeholder signing settings'; exit 2; }
mkdir -p output
ARCHIVE="$PWD/output/TDM-${BUILD_NUMBER}.xcarchive"
[[ ! -e "$ARCHIVE" ]] || { echo 'Archive already exists; choose another build number or move previous archive'; exit 2; }
xcodebuild -version
xcodebuild -project TDM.xcodeproj -scheme TDM -configuration Release -destination 'generic/platform=iOS' -archivePath "$ARCHIVE" DEVELOPMENT_TEAM="$TEAM_ID" PRODUCT_BUNDLE_IDENTIFIER="$BUNDLE_ID" CURRENT_PROJECT_VERSION="$BUILD_NUMBER" CODE_SIGN_STYLE=Automatic -allowProvisioningUpdates archive | tee "output/archive-${BUILD_NUMBER}.log"
/usr/libexec/PlistBuddy -c 'Print :ApplicationProperties:CFBundleIdentifier' "$ARCHIVE/Info.plist"
cat > output/ExportOptions.plist <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>method</key><string>app-store-connect</string><key>signingStyle</key><string>automatic</string><key>teamID</key><string>${TEAM_ID}</string><key>destination</key><string>export</string></dict></plist>
PLIST
xcodebuild -exportArchive -archivePath "$ARCHIVE" -exportPath "$PWD/output/IPA-${BUILD_NUMBER}" -exportOptionsPlist output/ExportOptions.plist -allowProvisioningUpdates | tee "output/export-${BUILD_NUMBER}.log"
echo 'IPA exported. Validate and upload via Xcode Organizer or Transporter; confirm processing and internal testers in App Store Connect.'

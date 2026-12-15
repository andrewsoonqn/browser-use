#!/bin/zsh
set -euo pipefail
cd "$(dirname "$0")/.."
d=$(mktemp -d)
trap 'rm -rf -- "$d"' EXIT
app="$d/Probe.app"
mkdir -p "$app/Contents/MacOS" "$d/general"
cat > "$app/Contents/Info.plist" <<'EOF'
<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>local.browseruse.probe</string><key>CFBundleExecutable</key><string>Probe</string><key>CFBundlePackageType</key><string>APPL</string><key>LSBackgroundOnly</key><true/></dict></plist>
EOF
cat > "$d/main.m" <<'EOF'
#import <AppKit/AppKit.h>
int main() {
  @autoreleasepool {
    NSApplication *app = [NSApplication sharedApplication];
    [app setActivationPolicy:NSApplicationActivationPolicyProhibited];
    [app finishLaunching];
    NSString *dir = NSBundle.mainBundle.bundlePath.stringByDeletingLastPathComponent;
    [NSProcessInfo.processInfo.arguments writeToFile:[dir stringByAppendingPathComponent:@"args"] atomically:YES];
    [@"{\"profile\":{\"exit_type\":\"Normal\"}}" writeToFile:[dir stringByAppendingPathComponent:@"general/Preferences"] atomically:YES encoding:NSUTF8StringEncoding error:NULL];
    [NSRunLoop.currentRunLoop runUntilDate:[NSDate dateWithTimeIntervalSinceNow:2]];
  }
  return 0;
}
EOF
clang -framework AppKit "$d/main.m" -o "$app/Contents/MacOS/Probe"
D="$d" node --input-type=module <<'JS'
import {execFileSync} from 'node:child_process'
import assert from 'node:assert/strict'
import {launchSetupBrowser} from './dist/chrome-launcher.js'
import {readFileSync} from 'node:fs'
const dir=process.env.D
const front=()=>execFileSync('/usr/bin/osascript',['-l','JavaScript','-e',"ObjC.import('AppKit'); $.NSWorkspace.sharedWorkspace.frontmostApplication.processIdentifier"],{encoding:'utf8'}).trim()
const before=front()
assert.ok(Number(before)>0)
const pending=launchSetupBrowser({executablePath:dir+'/Probe.app/Contents/MacOS/Probe',userDataDir:dir,profileDirectory:'general',url:'https://example.test/verification'})
const during=front()
const code=await pending
assert.equal(code,0)
assert.equal(before,during)
assert.equal(before,front())
assert.match(readFileSync(dir+'/args','utf8'),/https:\/\/example.test\/verification/)
console.log('PASS macOS Launch Services: windowless fixture, URL delivered, foreground unchanged before/during/after, clean shutdown')
JS

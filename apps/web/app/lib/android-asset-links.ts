// Lets the fliq Android app (cash.fliq.app) create and use passkeys for fliq.cash. Each fingerprint is the SHA-256 of
// a key that signs the app. The first is the development key that signs builds from Frank's machine. The second is the
// Solana dApp Store release key (keystore kept outside the repo, see fliq-mobile RELEASING.md). A Google Play signing
// key is added here once the app is on Google Play.
export const assetLinks = [
  {
    relation: ["delegate_permission/common.handle_all_urls", "delegate_permission/common.get_login_creds"],
    target: {
      namespace: "android_app",
      package_name: "cash.fliq.app",
      sha256_cert_fingerprints: [
        "A6:1F:8E:05:F6:10:C2:6E:D9:03:18:11:B7:A2:87:26:B5:60:40:81:87:99:10:CF:CA:AD:A5:B3:FC:49:8E:45",
        "9A:49:96:64:9E:D5:DC:F9:33:A9:3C:0C:07:06:12:B2:75:6F:04:11:21:48:C3:23:FA:79:6B:B8:1D:B0:D0:E6",
      ],
    },
  },
];

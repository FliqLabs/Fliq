import { assetLinks } from "../../lib/android-asset-links";

export function GET() {
  return Response.json(assetLinks);
}

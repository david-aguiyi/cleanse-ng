import MarketerSignupClient from "./MarketerSignupClient";
import { marketerConfig } from "@/config";

export const dynamic = "force-dynamic";

export default function MarketerSignupPage() {
  const siteUrl = marketerConfig.siteUrl.replace(/\/+$/, "");
  return <MarketerSignupClient siteUrl={siteUrl} />;
}

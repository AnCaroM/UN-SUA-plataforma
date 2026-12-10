import PersonalizationView from "../components/personalization-view";
import { readBranding } from "../../lib/branding-store.mjs";

export const dynamic = "force-dynamic";

export default async function Page() {
  return <PersonalizationView initial={await readBranding()}/>;
}

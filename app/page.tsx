import { Studio } from "@/components/studio";

function repositoryUrl(value: string | undefined) {
  if (!value) return;
  try {
    const url = new URL(value);
    if (url.origin === "https://github.com" && !url.username && !url.password &&
        /^\/[\w.-]+\/[\w.-]+\/?$/.test(url.pathname)) {
      return url.origin + url.pathname;
    }
  } catch { /* The optional setting can be omitted or left blank. */ }
}

export default function Page() {
  return <Studio github={repositoryUrl(process.env.PDF_STUDIO_GITHUB_URL)} year={new Date().getUTCFullYear()} />;
}

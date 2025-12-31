import json
import os
import sys
import urllib.error
import urllib.request


def get_env(key: str, default: str = "") -> str:
    val = os.getenv(key, default)
    return val.strip()


def send_chat(headers: dict, base: str, label: str) -> None:
    url = f"{base}/chat/completions"
    payload = {
        "model": "gemini-3-pro",
        "messages": [{"role": "user", "content": "ping"}],
    }
    data = json.dumps(payload).encode("utf-8")

    req = urllib.request.Request(url, data=data, headers=headers, method="POST")
    print(f"\n=== {label} ===")
    print(f"POST {url}")
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            body = resp.read().decode("utf-8", errors="replace")
            print(f"Status: {resp.status}")
            print(f"Body: {body[:800]}")
    except urllib.error.HTTPError as e:
        body = e.read().decode("utf-8", errors="replace")
        print(f"HTTPError {e.code}: {body}")
    except Exception as e:
        print(f"Error: {e}")


def main() -> None:
    base = get_env("API_BASE", get_env("OPENAI_BASE_URL", "https://noapi.ggb.today/v1"))
    base = base.rstrip("/")

    api_key = (
        get_env("OPENAI_API_KEY")
        or get_env("API_KEY")
        or get_env("GEMINI_API_KEY")
        or "sk-U9Urf8YXEOezLlOqtU5xHQcvaSQ3GLRdxdOvRgFECqP7OKLW"
    )

    if not api_key:
        print("No API key found in env (OPENAI_API_KEY/API_KEY/GEMINI_API_KEY).")
        sys.exit(1)

    bearer_headers = {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
    }
    api_key_headers = {
        "api-key": api_key,
        "Content-Type": "application/json",
    }

    print(f"Testing base: {base}")
    send_chat(bearer_headers, base, "Bearer header")
    send_chat(api_key_headers, base, "api-key header")


if __name__ == "__main__":
    main()

"""大模型接入层：支持各家厂商和第三方中转。

两种协议：
- anthropic：Anthropic 官方 SDK（Claude 官方或 Claude 协议的中转）
- openai：OpenAI 兼容协议（DeepSeek、通义千问、Kimi、智谱、豆包、OpenAI、OpenRouter、大部分中转）

对外入口：call(provider, system, messages, schema)；每次调用都记到 usage.jsonl。
"""
import datetime as dt
import json
import re
import threading
import time
from pathlib import Path

import anthropic
import openai

OFFICIAL_ANTHROPIC = "https://api.anthropic.com"

# 预设厂商。models 只是建议，界面里可以“获取模型列表”拿到最新的，也可以手填
PRESETS = [
    {"id": "anthropic", "name": "Claude（Anthropic 官方）", "protocol": "anthropic", "base_url": OFFICIAL_ANTHROPIC,
     "models": ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"], "proxy": "system",
     "key_url": "https://platform.claude.com"},
    {"id": "deepseek", "name": "DeepSeek", "protocol": "openai", "base_url": "https://api.deepseek.com",
     "models": ["deepseek-chat", "deepseek-reasoner"], "proxy": "none", "key_url": "https://platform.deepseek.com"},
    {"id": "qwen", "name": "通义千问（阿里云百炼）", "protocol": "openai",
     "base_url": "https://dashscope.aliyuncs.com/compatible-mode/v1",
     "models": ["qwen-plus", "qwen-max", "qwen-turbo"], "proxy": "none", "key_url": "https://bailian.console.aliyun.com"},
    {"id": "kimi", "name": "Kimi（月之暗面）", "protocol": "openai", "base_url": "https://api.moonshot.cn/v1",
     "models": [], "proxy": "none", "key_url": "https://platform.moonshot.cn"},
    {"id": "glm", "name": "智谱 GLM", "protocol": "openai", "base_url": "https://open.bigmodel.cn/api/paas/v4",
     "models": [], "proxy": "none", "key_url": "https://open.bigmodel.cn"},
    {"id": "doubao", "name": "豆包（火山方舟）", "protocol": "openai", "base_url": "https://ark.cn-beijing.volces.com/api/v3",
     "models": [], "proxy": "none", "key_url": "https://console.volcengine.com/ark",
     "model_hint": "填方舟里的模型 ID 或推理接入点 ID（ep-…）"},
    {"id": "openai", "name": "OpenAI", "protocol": "openai", "base_url": "https://api.openai.com/v1",
     "models": [], "proxy": "system", "key_url": "https://platform.openai.com"},
    {"id": "openrouter", "name": "OpenRouter", "protocol": "openai", "base_url": "https://openrouter.ai/api/v1",
     "models": [], "proxy": "system", "key_url": "https://openrouter.ai"},
    {"id": "custom-openai", "name": "第三方中转（OpenAI 协议）", "protocol": "openai", "base_url": "",
     "models": [], "proxy": "none", "custom": True},
    {"id": "custom-anthropic", "name": "第三方中转（Claude 协议）", "protocol": "anthropic", "base_url": "",
     "models": [], "proxy": "none", "custom": True},
]

# 已知价格（美元 / 百万 token）。其他厂商只显示 token 数
PRICES = {
    "claude-opus-5-5": (4.0, 20.0),
    "claude-sonnet-5-5": (2.0, 10.0),
    "claude-haiku-5-5": (0.10, 0.50),
}
CLAUDE_FALLBACK_MODELS = {"claude-opus-5-5", "claude-sonnet-5-5"}


class LLMError(Exception):
    pass


class Truncated(LLMError):
    """输出到了长度上限还没写完（推理型模型的“思考”也算在里面）。"""


# ------------------------------------------------------------------ 代理
def system_proxy():
    """系统代理：环境变量 HTTPS_PROXY / HTTP_PROXY，再看 Windows 系统代理（v2rayN、Clash 等会写这里）。"""
    import os
    for k in ("HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy"):
        if os.environ.get(k):
            return os.environ[k]
    import sys
    if sys.platform != "win32":
        import urllib.request        # macOS：这里会读系统设置里的代理
        px = urllib.request.getproxies()
        return px.get("https") or px.get("http") or ""
    try:
        import winreg
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER,
                            r"Software\Microsoft\Windows\CurrentVersion\Internet Settings") as key:
            if winreg.QueryValueEx(key, "ProxyEnable")[0]:
                server = winreg.QueryValueEx(key, "ProxyServer")[0]
                if "=" in server:   # 形如 http=host:port;https=host:port
                    parts = dict(p.split("=", 1) for p in server.split(";") if "=" in p)
                    server = parts.get("https") or parts.get("http") or ""
                if server:
                    return server if "://" in server else f"http://{server}"
    except OSError:
        pass
    return ""


def resolve_proxy(p):
    mode = (p.get("proxy") or "none").strip()
    if mode == "system":
        return system_proxy()
    if mode == "none":
        return ""
    return mode            # 直接填的代理地址


# ------------------------------------------------------------------ 客户端
def _timeout(quick, proofreading=False):
    if quick:
        return 20.0, 10.0
    return (180.0 if proofreading else 900.0), 20.0


def _anthropic_client(p, quick=False, proofreading=False):
    t, c = _timeout(quick, proofreading)
    proxy = resolve_proxy(p)
    kw = {"api_key": p["api_key"], "max_retries": 0 if quick or proofreading else 3,
          "timeout": anthropic.Timeout(t, connect=c),
          # 显式写接口地址：不继承系统里的 ANTHROPIC_BASE_URL，免得被悄悄转发到别处
          "base_url": (p.get("base_url") or OFFICIAL_ANTHROPIC).rstrip("/")}
    # 走代理时用 SDK 自带的 HTTP 客户端；不走代理时也要显式给一个，避免继承系统代理
    kw["http_client"] = anthropic.DefaultHttpxClient(proxy=proxy or None, trust_env=False)
    return anthropic.Anthropic(**kw)


def _openai_client(p, quick=False, proofreading=False):
    t, c = _timeout(quick, proofreading)
    proxy = resolve_proxy(p)
    if not p.get("base_url"):
        raise LLMError("还没有填写接口地址")
    return openai.OpenAI(
        api_key=p["api_key"], base_url=p["base_url"].rstrip("/"), max_retries=0 if quick or proofreading else 3,
        timeout=openai.Timeout(t, connect=c),
        http_client=openai.DefaultHttpxClient(proxy=proxy or None, trust_env=False))


def explain(e):
    """把各家接口的错误翻译成用户能处理的一句话。"""
    for mod in (anthropic, openai):
        if isinstance(e, mod.AuthenticationError):
            return "API Key 不对或已失效，请重新填写"
        if isinstance(e, mod.PermissionDeniedError):
            return "这个 API Key 没有权限调用该模型"
        if isinstance(e, mod.NotFoundError):
            return "找不到这个模型或接口地址不对，请检查模型名和接口地址"
        if isinstance(e, mod.RateLimitError):
            return "调用太频繁或余额不足，稍后再试"
        if isinstance(e, mod.APITimeoutError):
            return "连接超时：请检查网络和代理设置"
        if isinstance(e, mod.APIConnectionError):
            return "连不上服务器：请检查网络、代理设置和接口地址"
        if isinstance(e, mod.APIStatusError):
            msg = getattr(e, "message", "") or str(e)
            return f"接口出错（{e.status_code}）：{msg[:200]}"
    return str(e)


def _is_official(p):
    return (p.get("base_url") or OFFICIAL_ANTHROPIC).rstrip("/") == OFFICIAL_ANTHROPIC


# ------------------------------------------------------------------ 功能
def test(p):
    """发一句话试试，返回模型的回复。"""
    try:
        if p["protocol"] == "anthropic":
            r = _anthropic_client(p, quick=True).messages.create(
                model=p["model"], max_tokens=64, messages=[{"role": "user", "content": "回复“连接正常”四个字。"}])
            return next((b.text for b in r.content if b.type == "text"), "").strip()
        r = _openai_client(p, quick=True).chat.completions.create(
            model=p["model"], max_tokens=32, messages=[{"role": "user", "content": "回复“连接正常”四个字。"}])
        return (r.choices[0].message.content or "").strip()
    except LLMError:
        raise
    except Exception as e:  # noqa: BLE001
        raise LLMError(explain(e)) from e


def list_models(p):
    try:
        if p["protocol"] == "anthropic":
            return sorted(m.id for m in _anthropic_client(p, quick=True).models.list())
        return sorted(m.id for m in _openai_client(p, quick=True).models.list())
    except LLMError:
        raise
    except Exception as e:  # noqa: BLE001
        raise LLMError(explain(e)) from e


def _parse_json(text):
    text = (text or "").strip()
    m = re.search(r"```(?:json)?\s*(.*?)```", text, re.S)
    if m:
        text = m.group(1).strip()
    if not text.startswith("{"):
        i, j = text.find("{"), text.rfind("}")
        if i >= 0 and j > i:
            text = text[i:j + 1]
    return json.loads(text)


def _schema_note(schema):
    return ("\n\n只输出一个 JSON 对象，不要输出别的文字。JSON 必须符合这个 JSON Schema：\n"
            + json.dumps(schema, ensure_ascii=False))


# ------------------------------------------------------------------ 用量与计费
from config import USAGE_FILE  # noqa: E402
CACHE_READ_RATIO = {"claude-opus-5-5": 0.05, "claude-sonnet-5-5": 0.05}     # 其余按输入价的 0.1 估
_usage_lock = threading.Lock()


def price_of(p, model):
    """返回 (输入价, 输出价, 缓存命中价, 币种)，单位每百万 token；不知道价格返回 None。"""
    pin, pout = p.get("price_in"), p.get("price_out")
    if pin not in (None, "") and pout not in (None, ""):
        hit = p.get("price_hit")
        pin, pout = float(pin), float(pout)
        return pin, pout, float(hit) if hit not in (None, "") else pin * 0.1, p.get("currency") or "¥"
    if p.get("protocol") == "anthropic" and _is_official(p):
        base = PRICES.get(model) or PRICES.get(p.get("model"))
        if base:
            return base[0], base[1], base[0] * CACHE_READ_RATIO.get(model, 0.1), "$"
    return None


def cost_of(p, u):
    pr = price_of(p, u["model"])
    if not pr:
        return None, ""
    pin, pout, phit, cur = pr
    write_x = 2.0 if u.get("ttl") == "1h" else 1.25
    c = (u["input_tokens"] * pin + u["cache_write"] * pin * write_x + u["cache_read"] * phit
         + u["output_tokens"] * pout) / 1e6
    return round(c, 5), cur


def record(entry):
    """每次调用都追加一行到 usage.jsonl，用量页面从这里统计。"""
    try:
        with _usage_lock, USAGE_FILE.open("a", encoding="utf-8") as fh:
            fh.write(json.dumps(entry, ensure_ascii=False) + "\n")
    except OSError:
        pass


def load_usage():
    if not USAGE_FILE.exists():
        return []
    out = []
    for line in USAGE_FILE.read_text(encoding="utf-8", errors="ignore").splitlines():
        try:
            out.append(json.loads(line))
        except ValueError:
            continue
    return out


# ------------------------------------------------------------------ 调用
def call(p, system, messages, schema=None, max_tokens=16000, purpose="", meeting="", cache=False):
    """统一入口。system 是固定前缀（会被缓存），messages 是 [{role, content}]。

    有 schema 时返回解析好的 JSON，否则返回文字。返回 (结果, usage)。
    cache=True：Claude 显式缓存 system 和对话；OpenAI 兼容的厂商（DeepSeek、通义、Kimi 等）
    本身就按前缀自动缓存，只要 system 和历史消息一字不差。
    """
    if not p.get("api_key"):
        raise LLMError("还没有填写 API Key")
    if not p.get("model"):
        raise LLMError("还没有选择模型")
    # 重构和圆桌由发起方显式传入所选指令；其他功能共用任务开始时的快照。
    if purpose != "重构讲稿":
        skill = p.get("skill_defaults", {}).get(purpose)
        if skill:
            system += ("\n\n本次任务采用的附加工作方法（保持以上任务、引文和返回格式要求）：\n"
                       + skill["instructions"])
    t0 = time.time()
    try:
        bounded = purpose in ("校对", "纪要", "纪要分段")
        if p["protocol"] == "anthropic":
            out, u = _claude(p, system, messages, schema, max_tokens, cache, proofreading=bounded)
        else:
            out, u = _openai(p, system, messages, schema, max_tokens, proofreading=bounded)
    except LLMError:
        raise
    except Exception as e:  # noqa: BLE001
        raise LLMError(explain(e)) from e
    u["cost"], u["currency"] = cost_of(p, u)
    u.update(provider=p.get("name", p["id"]), provider_id=p["id"], purpose=purpose, meeting=meeting,
             seconds=round(time.time() - t0, 1), ts=dt.datetime.now().isoformat(timespec="seconds"))
    record(u)
    u["cost_usd"] = u["cost"] if u["currency"] == "$" else None     # 兼容旧字段
    return out, u


def complete_json(p, system, user, schema, max_tokens=32000, purpose="", meeting=""):
    return call(p, system, [{"role": "user", "content": user}], schema, max_tokens, purpose, meeting)


def _claude(p, system, messages, schema, max_tokens, cache, proofreading=False):
    client = _anthropic_client(p, proofreading=proofreading)
    ttl = "1h" if cache and _is_official(p) else None     # 看完纪要再追问，常常隔了五分钟以上
    cc = {"type": "ephemeral", **({"ttl": ttl} if ttl else {})}
    params = dict(model=p["model"], max_tokens=max_tokens,
                  system=[{"type": "text", "text": system, **({"cache_control": cc} if cache else {})}],
                  messages=messages)
    if cache and len(messages) > 1:
        params["cache_control"] = cc          # 自动缓存对话尾部，下一轮追问直接命中
    if schema:
        params["output_config"] = {"format": {"type": "json_schema", "schema": schema}}
    if p["model"].startswith("claude-opus-5") or p["model"].startswith("claude-haiku-5-5"):
        params.setdefault("output_config", {})["effort"] = "medium"   # 纪要和问答用同样的 effort，缓存才能共用

    def run(kw):
        if _is_official(p) and p["model"] in CLAUDE_FALLBACK_MODELS:
            # 被安全分类器拒绝时由服务器自动换模型重试
            with client.beta.messages.stream(betas=["server-side-fallback-2026-07-01"], fallbacks="default", **kw) as s:
                return s.get_final_message()
        with client.messages.stream(**kw) as s:
            return s.get_final_message()

    try:
        msg = run(params)
    except anthropic.BadRequestError:
        if _is_official(p):
            raise
        # 有的中转不支持结构化输出 / 缓存参数：去掉再试，JSON 改成在提示里要求
        params.pop("cache_control", None)
        if schema:
            params.pop("output_config", None)
            params["system"] = [{"type": "text", "text": system + _schema_note(schema)}]
        msg = run(params)
    if msg.stop_reason == "refusal":
        raise LLMError("模型拒绝处理这段内容")
    if msg.stop_reason == "max_tokens":
        raise Truncated("模型输出太长被截断了")
    text = "".join(b.text for b in msg.content if b.type == "text")
    us = msg.usage
    u = {"model": msg.model, "input_tokens": us.input_tokens or 0, "output_tokens": us.output_tokens or 0,
         "cache_read": getattr(us, "cache_read_input_tokens", 0) or 0,
         "cache_write": getattr(us, "cache_creation_input_tokens", 0) or 0, "ttl": ttl or "5m"}
    if not schema:
        return text.strip(), u
    try:
        return _parse_json(text), u
    except ValueError as e:
        raise LLMError("模型返回的内容不是合法 JSON，请重试或换个模型") from e


def _openai_usage(r):
    us = r.usage
    if not us:
        return 0, 0, 0
    prompt = us.prompt_tokens or 0
    extra = getattr(us, "model_extra", None) or {}
    hit = extra.get("prompt_cache_hit_tokens")                              # DeepSeek
    if hit is None:
        det = getattr(us, "prompt_tokens_details", None)                    # OpenAI / 通义 / Kimi 等
        hit = getattr(det, "cached_tokens", 0) if det else 0
    hit = int(hit or 0)
    return max(prompt - hit, 0), hit, us.completion_tokens or 0


def _create(client, kw, json_mode):
    """发请求；模型不支持 JSON 模式、或 max_tokens 超过它的上限时，自动降级再试。"""
    for _ in range(4):
        try:
            if json_mode:
                return client.chat.completions.create(response_format={"type": "json_object"}, **kw)
            return client.chat.completions.create(**kw)
        except openai.BadRequestError as e:
            msg = str(e).lower()
            if "max_tokens" in msg or "max_completion" in msg or "maximum" in msg and "token" in msg:
                if kw["max_tokens"] <= 4096:
                    raise
                kw["max_tokens"] = 8192 if kw["max_tokens"] > 8192 else 4096
            elif json_mode:
                json_mode = False
            else:
                raise
    return client.chat.completions.create(**kw)


def _openai(p, system, messages, schema, max_tokens, proofreading=False):
    client = _openai_client(p, proofreading=proofreading)
    # system 保持一字不差（才能命中前缀缓存）；JSON 要求放在最后一条用户消息里
    msgs = [{"role": "system", "content": system}] + [dict(m) for m in messages]
    if schema:
        msgs[-1]["content"] += _schema_note(schema)
    kw = dict(model=p["model"], messages=msgs, max_tokens=max_tokens)
    u = {"model": p["model"], "input_tokens": 0, "output_tokens": 0, "cache_read": 0, "cache_write": 0}
    for attempt in range(2):
        r = _create(client, kw, schema)
        tin, hit, tout = _openai_usage(r)
        u["input_tokens"] += tin
        u["cache_read"] += hit
        u["output_tokens"] += tout
        u["model"] = r.model or p["model"]
        choice = r.choices[0]
        if choice.finish_reason == "length":
            raise Truncated("模型输出太长被截断了")
        if not schema:
            return (choice.message.content or "").strip(), u
        try:
            return _parse_json(choice.message.content), u
        except ValueError:
            if attempt:
                break
            msgs.append({"role": "assistant", "content": choice.message.content or ""})
            msgs.append({"role": "user", "content": "上面的输出不是合法 JSON。请只输出符合要求的 JSON 对象。"})
    raise LLMError("模型返回的内容不是合法 JSON，请重试或换个模型")

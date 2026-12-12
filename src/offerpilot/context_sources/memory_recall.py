"""Bounded, deterministic selection of user-confirmed personal statements.

This ranks existing records for one request. It never infers new memories,
changes their category/expiry, or promotes personal statements to evidence.
"""
from __future__ import annotations

from collections import Counter
from dataclasses import dataclass
from datetime import datetime, timezone
import re
import unicodedata

# Business map: docs/architecture/code-map/knowledge-memory.md.
QUERY_LIMIT = 500
CONTENT_LIMIT = 2000

# Deliberately finite bilingual concepts, supplemented by exact word/CJK-bigram
# matches for names and subjects outside this vocabulary. English aliases match
# complete words so "Go" cannot match "goals" or "negotiation".
_CONCEPTS: dict[str, tuple[str, ...]] = {
    "interview": ("面试", "笔试", "复试", "一面", "二面", "interview", "interviews"),
    "resume": ("简历", "履历", "resume", "résumé", "cv", "curriculum vitae"),
    "career": ("求职", "职业", "岗位", "职位", "投递", "换工作", "找工作", "工作地点", "通勤",
               "远程工作", "job", "jobs", "career", "job search", "job hunting", "commute"),
    "compensation": ("谈薪", "薪资", "薪酬", "工资", "年薪", "月薪", "底薪", "待遇",
                     "奖金", "福利", "股权", "salary", "salaries", "compensation", "base pay", "wages",
                     "negotiate", "negotiation", "benefits", "equity"),
    "offer": ("录用", "入职通知", "offer"),
    "health": ("健康", "疾病", "病史", "服药", "诊断", "用药", "health", "medical",
               "diagnosis", "medication"),
    "contact": ("手机号", "电话号码", "家庭住址", "邮箱地址", "phone number", "home address",
                "email address"),
    "cache": ("缓存", "cache", "caching"),
    "api": ("接口", "api", "endpoint", "endpoints"),
    "testing": ("测试", "断言", "testing", "test", "tests", "assertion", "assertions"),
    "debugging": ("故障", "排障", "定位问题", "排查", "debug", "debugging", "troubleshoot",
                  "troubleshooting"),
    "frontend": ("前端", "页面布局", "frontend", "front-end", "css"),
    "backend": ("后端", "服务端", "backend", "back-end", "server-side"),
    "algorithm": ("算法", "数据结构", "algorithm", "algorithms", "data structure"),
    "database": ("数据库", "主从复制", "从库", "读写分离", "database", "databases", "sql",
                 "mysql", "innodb", "postgres", "postgresql", "sqlite"),
    "queue": ("消息队列", "消息中间件", "消息消费", "消费者", "消息积压", "消息堆积",
              "message queue", "message broker", "kafka", "rabbitmq", "rocketmq"),
    "orchestration": ("容器编排", "容器集群", "k8s", "kubernetes", "container orchestration"),
    "jvm": ("java 虚拟机", "java虚拟机", "垃圾回收", "jvm", "gc", "garbage collection"),
    "tcp": ("拥塞控制", "慢启动", "三次握手", "四次挥手", "tcp", "congestion control"),
    "concurrency": ("并发", "互斥", "死锁", "乐观锁", "悲观锁", "分布式锁", "线程池",
                    "concurrency", "mutex", "deadlock", "thread pool", "optimistic locking"),
    "system_design": ("系统设计", "架构设计", "system design", "architecture"),
}
_SENSITIVE_CONCEPTS = frozenset({"compensation", "health", "contact"})
_EXPRESSION_TERMS = (
    "简洁", "简短", "先给结论", "先说结论", "分点", "段落", "语气",
    "措辞", "篇幅", "回答时", "每次回答", "回复时", "建议中", "表达方式",
    "concise", "brief", "bullet", "bullets", "tone", "response format",
    "short answers", "short responses", "step by step", "step-by-step", "plain language",
    "answer style", "response style", "detailed answers", "conclusion first",
)
_LANGUAGE_RESPONSE = re.compile(
    r"(?:回答|回复|表达|作答|解释).{0,12}(?:中文|英文|英语|汉语)"
    r"|(?:中文|英文|英语|汉语).{0,12}(?:回答|回复|表达|作答)"
    r"|(?:改为|改用|优先用|默认用)(?:中文|英文|英语|汉语)"
    r"|^(?:请)?(?:用|使用)(?:中文|英文|英语|汉语)(?=$|[，,。.!！?？])"
    r"|\b(?:respond|reply|replies|answer|answers|responses)\b.{0,24}\b(?:english|chinese)\b"
    r"|^(?:please\s+)?(?:use|switch to)\s+(?:english|chinese)\b"
    r"|(?:prefer|偏好|喜欢)\s*(?:中文|英文|英语|汉语|english|chinese)(?=$|[，,。.!！?？])"
)
_ENGLISH_STOP = frozenset(
    "a an the i me my mine we our you your it its is am are be been to of for on in at and or "
    "but with without this that these those do does should would could can may please help "
    "how what when where why which who tell give explain about want need like prefer use "
    "using current request question next now again advice answer reply only not no more "
    "prepare preparing practice practicing some any provide continue further tip tips "
    "suggestion suggestions recommendation recommendations project projects experience "
    "example examples recent recently".split()
)
_CJK_FILLER = (
    "请帮我", "能帮我", "可以帮我", "帮我", "请给出", "请给我", "给出", "给我", "请问",
    "看看", "怎么", "如何", "什么", "是否", "当前问题", "当前请求", "本次请求", "这个问题",
    "问题", "请求", "建议", "回答", "继续", "下一步", "解释", "讲清楚", "详细说明", "说明",
    "我希望", "我喜欢", "我想", "我的", "需要", "准备", "练习", "学习", "关于", "一下",
    "本次", "这次", "目前", "最近", "现在", "请", "一些", "一点", "几条", "两条",
    "三条", "有关", "相关", "给点", "给些", "帮忙",
)
_CJK_STOP = frozenset({"的是", "是我", "我在", "我会", "可以", "一下", "时候", "时我",
                       "项目", "经历", "例子", "最近", "未来", "对方", "系统", "负责", "暂时", "半年"})
# An interview notification can be the input of a simple conversion. Do not
# treat that alone as a request to personalize an interview preparation plan.
_UTILITY_QUERY = re.compile(
    r"时间.{0,15}(?:换算|换成|转成|是几点)|(?:时区|时间)转换|time zone conversion"
    r"|(?:文件|附件|照片|图片|证件照|pdf).{0,25}(?:重发|重新发送|压缩|打不开|损坏|过大)"
    r"|(?:压缩|重发|重新发送).{0,12}(?:文件|附件|照片|图片|证件照|pdf)"
)
_JOB_DECISION = re.compile(r"适合我|我适合|值得.{0,4}(?:面|去|投|入职)|good fit for me|should i apply")
# Explicit personal requests can refer to a category without naming an
# individual record. Keep these weaker than topic and style matches.
_CATEGORY_REQUESTS = {
    "experience": re.compile(r"我.{0,12}(?:经历|案例|工作经验)|亲身经历|my (?:experience|background)"),
    "skill": re.compile(r"作品集|我.{0,8}(?:能力|技能|技术栈)|my (?:skills|portfolio)"),
}
# Short, explicit personal constraints can be useful for a job decision even
# when the statement omits the word "job" (e.g. a city or employer constraint).
# A category alone never makes arbitrary goals relevant to all career questions.
_CAREER_CONSTRAINT = re.compile(
    r"(?:只考虑|只接受|只投|优先考虑|希望留在|想留在|不接受加班|不接受出差|在[^，。！？]{1,12}工作)"
    r"|\b(?:only consider|only accept|only apply|prefer to stay|unwilling to relocate)\b"
)
_WORDS = re.compile(r"[a-z0-9_]+(?:[-./][a-z0-9_]+)*")
_CJK = re.compile(r"[㐀-鿿豈-﫿぀-ヿ가-힯]{2,}")
_OPT_OUT = re.compile(
    r"^(?:(?:本轮|本次|这轮|这次)(?:请)?(?:不|不要|别)(?:使用|用|调用)(?:已保存的|保存的|个人)?记忆"
    r"|(?:please\s+)?(?:don't|do\s+not)\s+(?:use|include|reference)\s+(?:my\s+)?"
    r"(?:(?:saved|stored)\s+)?memor(?:y|ies)\s+(?:this\s+(?:turn|time)|for\s+this\s+turn))"
    r"(?=$|[\s，,。.!！?？;；])"
)


@dataclass(frozen=True)
class MemoryCandidate:
    item: dict[str, object]
    confirmed_at: str


def _normalize(value: str) -> str:
    return re.sub(r"\s+", " ", unicodedata.normalize("NFKC", value).casefold()).replace("’", "'")


def memory_opt_out(query: str) -> bool:
    """Honor an explicit leading instruction for this turn, without a settings write."""
    return _OPT_OUT.match(_normalize(query[:QUERY_LIMIT]).lstrip()) is not None


def _contains(text: str, phrase: str) -> bool:
    # Most aliases are absent. Avoid running a boundary regex for each miss
    # while the optional-source snapshot holds a bounded read lease.
    if phrase not in text:
        return False
    return not phrase.isascii() or re.search(
        r"(?<![a-z0-9_])" + re.escape(phrase) + r"(?![a-z0-9_])", text
    ) is not None


def _concepts(text: str) -> frozenset[str]:
    return frozenset(name for name, aliases in _CONCEPTS.items()
                     if any(_contains(text, alias) for alias in aliases))


def _terms(text: str) -> frozenset[str]:
    words = {word for word in _WORDS.findall(text) if word not in _ENGLISH_STOP and not word.isdigit()}
    for filler in _CJK_FILLER:
        text = text.replace(filler, " ")
    words.update(run[index:index + size] for run in _CJK.findall(text) for size in (2, 3)
                 for index in range(len(run) - size + 1)
                 if run[index:index + size] not in _CJK_STOP)
    return frozenset(words)


def _confirmed_instant(value: str) -> datetime:
    # Confirmation time is only a deterministic tie-breaker. It never implies
    # expiry. Legacy timestamps without a zone are treated as UTC for ordering.
    instant = datetime.fromisoformat(value)
    return instant.replace(tzinfo=timezone.utc) if instant.tzinfo is None else instant.astimezone(timezone.utc)


def rank_memories(candidates: list[MemoryCandidate], query: str) -> tuple[list[dict[str, object]], int]:
    """Return relevant intact items, ordered by topic score, confirmation time and ID.

    Missing-topic requests keep the previous generic recall behavior. Sensitive
    topics still require an explicit matching topic. A general expression
    preference is reusable only when the same record has no domain restriction.
    Counts report irrelevance separately from the loader's later byte budget.
    """
    normalized_query = _normalize(query[:QUERY_LIMIT])
    query_terms = _terms(normalized_query)
    query_concepts = _concepts(normalized_query)
    if _JOB_DECISION.search(normalized_query):
        query_concepts |= {"career"}
    utility = _UTILITY_QUERY.search(normalized_query) is not None
    requested = {name for name, pattern in _CATEGORY_REQUESTS.items() if pattern.search(normalized_query)}
    if "resume" in query_concepts:
        requested.add("experience")
    generic = not query_terms and not query_concepts and not requested
    prepared = []
    for candidate in candidates:
        content = _normalize(str(candidate.item["content"])[:CONTENT_LIMIT])
        prepared.append((candidate, content, _terms(content), _concepts(content)))
    frequencies = Counter(term for _, _, terms, _ in prepared for term in terms)
    ranked: list[tuple[int, datetime, str, dict[str, object]]] = []
    for candidate, content, terms, concepts in prepared:
        # Shared generic wording (e.g. "interview") cannot release a salary,
        # health or contact record into a different question.
        if (concepts & _SENSITIVE_CONCEPTS) - query_concepts:
            continue
        category = candidate.item.get("category", "unclassified")
        expression = (not concepts and category in {"preference", "unclassified"}
                      and (any(_contains(content, phrase) for phrase in _EXPRESSION_TERMS)
                           or _LANGUAGE_RESPONSE.search(content) is not None))
        if utility and not expression:
            continue
        # "Only accept" also occurs in salary and response-style preferences.
        # Infer a job constraint only if there is no more specific topic.
        career_constraint = (not expression and not (concepts - {"career"})
                             and category in {"preference", "goal", "unclassified"}
                             and _CAREER_CONSTRAINT.search(content) is not None)
        if career_constraint and not generic and "career" not in query_concepts:
            continue
        overlap = query_terms & terms
        # One ubiquitous fragment must not release a whole profile into an
        # unrelated task. Exact identifiers, longer phrases and rarer words
        # remain useful without needing a closed vocabulary of technical topics.
        distinctive = {term for term in overlap if term.isascii() or len(term) >= 3
                       or frequencies[term] <= max(2, len(candidates) // 3)}
        shared_concepts = query_concepts & concepts
        if career_constraint and "career" in query_concepts:
            shared_concepts |= {"career"}
        category_match = category in requested
        if not (generic or distinctive or shared_concepts or expression or category_match):
            continue
        # Integer inverse document frequency avoids hash-seed/floating-point
        # ordering differences. At most 100 records and 500 query characters.
        score = (1000 * int(bool(distinctive or shared_concepts))
                 + sum(100 // frequencies[term] for term in overlap)
                 + 400 * len(shared_concepts) + 150 * int(expression) + 50 * int(category_match))
        ranked.append((score, _confirmed_instant(candidate.confirmed_at), str(candidate.item["id"]), candidate.item))
    ranked.sort(key=lambda entry: entry[2])
    ranked.sort(key=lambda entry: (entry[0], entry[1]), reverse=True)
    return [entry[3] for entry in ranked], len(candidates) - len(ranked)

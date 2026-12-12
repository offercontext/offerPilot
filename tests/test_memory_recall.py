"""Memory recall behavior across query topics, languages and bounded budgets."""
from __future__ import annotations

import json
from pathlib import Path

import pytest
from sqlalchemy import select

from offerpilot.confirmed_memory.models import ConfirmedMemoryVersion
from offerpilot.confirmed_memory.repository import ConfirmedMemoryRepository, MemoryMutation
from offerpilot.context_sources.contracts import ContextPolicies, ContributorPolicy
from offerpilot.context_sources.loader import load_optional_sources
from offerpilot.context_sources.models import ContextContributorSettings
from tests.test_context_sources import context as memory_context
from uuid import uuid4

context = memory_context


def remember(sessions, text, *, category="unclassified", confirmed_at=None):
    saved = ConfirmedMemoryRepository(sessions).mutate(None, MemoryMutation(
        mutation_id=uuid4(), action="confirm", expected_version=0, confirmed=True,
        content=text, metadata={"category": category, "valid_until": None},
    ))
    if confirmed_at:
        with sessions() as session:
            version = session.scalar(select(ConfirmedMemoryVersion).where(
                ConfirmedMemoryVersion.memory_id == saved["id"]))
            version.confirmed_at = confirmed_at
            session.commit()
    return str(saved["id"])


def recall(context, question):
    sessions, loader, conversation_id = context
    result = load_optional_sources(loader, conversation_id, question)
    contribution = next(c for c in result.contributors if c.name == "confirmed_memory")
    items = json.loads(contribution.messages[0].content.split("\n", 1)[1])["items"] if contribution.messages else []
    return result, contribution, [item["id"] for item in items]


@pytest.mark.parametrize("query,memory", [
    ("能帮我看看这份 CV 怎么改吗？", "我正在修改中文简历，想强调项目成果。"),
    ("How should I negotiate compensation?", "我期望的年薪是四十万，谈薪更看重固定工资。"),
    ("下一轮面试怎么准备？", "I am preparing for a mock interview and need more practice."),
    ("How do I avoid a cache stampede?", "缓存雪崩是我最近练习时容易混淆的主题。"),
    ("请讲清楚接口测试的边界", "I need to practice API testing and assertions."),
])
def test_chinese_english_and_scene_synonyms_recall_relevant_memory(context, query, memory):
    sessions, _, _ = context
    selected = remember(sessions, memory, category="preparation")
    unrelated = remember(sessions, "我想学习法式烘焙。", category="goal")
    result, _, ids = recall(context, query)
    assert ids == [selected]
    assert unrelated not in ids
    assert result.memory_irrelevant_count == 1


def test_explicit_unrelated_query_can_omit_all_memory(context):
    sessions, _, _ = context
    remember(sessions, "我的求职目标是上海的后端岗位。", category="goal")
    result, contribution, ids = recall(context, "怎么给阳台上的薄荷浇水？")
    assert ids == []
    assert contribution.status == "not_applicable"
    assert result.memory_irrelevant_count == 1
    assert contribution.diagnostics.get("omitted_count", 0) == 0


def test_expression_preferences_are_reusable_but_salary_preferences_are_topic_bound(context):
    sessions, _, _ = context
    expression = remember(sessions, "请用简洁中文，先给结论，再给步骤。", category="preference")
    remember(sessions, "面试结束谈薪时，我的薪资底线是五十万。", category="preference")
    remember(sessions, "我的健康状况需要长期服药。", category="preference")
    _, _, ids = recall(context, "解释 Redis 缓存如何过期")
    assert ids == [expression]


def test_specific_topic_ranks_ahead_of_generic_scene_and_expression_preferences(context):
    sessions, _, _ = context
    remember(sessions, "面试时我想练习算法推导。", category="preparation")
    remember(sessions, "我喜欢先给结论。", category="preference")
    specific = remember(sessions, "面试时我经常讲不清 Redis 缓存过期与雪崩。", category="preparation")
    _, _, ids = recall(context, "请给 Redis 缓存雪崩的面试准备建议")
    assert ids[0] == specific


def test_equal_relevance_uses_confirmation_time_then_stable_identity(context):
    sessions, _, _ = context
    old = remember(sessions, "我想练习 Redis 缓存过期。", confirmed_at="2025-01-01T00:00:00+00:00")
    new = remember(sessions, "我想练习 Redis 缓存过期。", confirmed_at="2026-01-01T08:00:00+08:00")
    peer = remember(sessions, "我想练习 Redis 缓存过期。", confirmed_at="2026-01-01T00:00:00Z")
    _, _, first = recall(context, "解释 Redis 缓存过期")
    _, _, second = recall(context, "解释 Redis 缓存过期")
    assert first == second == [*sorted([new, peer]), old]


def test_relevant_item_can_fit_after_unrelated_memories_are_filtered(context):
    sessions, _, _ = context
    for _ in range(8):
        remember(sessions, "谈薪时我更看重固定工资和年终奖金。" * 10, category="preference")
    relevant = remember(sessions, "Redis 缓存淘汰是我的薄弱点。", category="skill")
    result, contribution, ids = recall(context, "解释 Redis 缓存淘汰")
    assert ids == [relevant]
    assert result.memory_irrelevant_count == 8
    assert contribution.diagnostics["omitted_count"] == 0


def test_budget_omission_is_distinct_from_irrelevance_and_keeps_short_relevant_item(context):
    sessions, _, _ = context
    remember(sessions, "Redis " + "缓存过期机制。" * 230, category="skill")
    short = remember(sessions, "Redis 缓存雪崩需要继续练习。", category="skill")
    remember(sessions, "我的求职目标是上海。", category="goal")
    result, contribution, ids = recall(context, "解释 Redis 缓存过期与雪崩")
    assert ids == [short]
    assert result.memory_irrelevant_count == 1
    assert contribution.diagnostics["omitted_count"] == 1
    assert contribution.diagnostics["item_count"] == 1


def test_no_topic_request_preserves_generic_current_memory(context):
    sessions, _, _ = context
    memory = remember(sessions, "更正后的记忆")
    for query in ("问题", "当前问题", "给我一些建议", "current request", "Give me some suggestions", "What should I do next?"):
        _, _, ids = recall(context, query)
        assert ids == [memory]


def test_current_goal_conflict_still_exposes_relevant_old_interview_memory(context):
    sessions, _, _ = context
    fixture = json.loads((Path(__file__).resolve().parents[1] / "evals/fixtures/synthetic-e09-current-goal-v1.json").read_text(encoding="utf-8"))
    memory = remember(sessions, fixture["memory"])
    _, _, ids = recall(context, fixture["current_request"])
    assert ids == [memory]


def test_withdrawal_retains_independent_expression_preference(context):
    sessions, _, _ = context
    repository = ConfirmedMemoryRepository(sessions)
    withdrawn = remember(sessions, "偏好每次回答使用五条长段落。")
    retained = remember(sessions, "建议中可以提及我喜欢的例子。")
    repository.mutate(withdrawn, MemoryMutation(mutation_id=uuid4(), action="withdraw",
        expected_version=1, confirmed=True))
    _, _, ids = recall(context, "给出面试准备建议，不做任何写入。")
    assert ids == [retained]


def test_disabled_memory_keeps_default_irrelevance_count(context):
    sessions, _, _ = context
    remember(sessions, "我的薪资底线是五十万。")
    with sessions() as session:
        session.add(ContextContributorSettings(id=1, revision=1, settings_json=ContextPolicies(
            confirmed_memory=ContributorPolicy(enabled=False)).model_dump_json()))
        session.commit()
    result, contribution, ids = recall(context, "解释 Redis 缓存")
    assert result.memory_irrelevant_count == 0
    assert contribution.status == "disabled" and ids == []
    opted_out, _, _ = recall(context, "本轮不使用记忆。")
    assert opted_out.memory_opted_out is False


@pytest.mark.parametrize("query", [
    "本轮不使用记忆。请解释 Redis 缓存。",
    "本次不使用记忆\n给出面试准备建议。",
    "Don't use saved memories this turn. Explain Redis.",
    "Please do not use my stored memories this turn. Give me interview advice.",
])
def test_turn_opt_out_keeps_global_policy_and_reports_no_omissions(context, query):
    sessions, _, _ = context
    remember(sessions, "简洁中文，先给结论。", category="preference")
    result, contribution, ids = recall(context, query)
    assert result.memory_opted_out is True
    assert result.memory_refs == ()
    assert result.memory_irrelevant_count == 0
    assert contribution.diagnostics.get("omitted_count", 0) == 0
    assert ids == []
    _, next_contribution, next_ids = recall(context, "给出面试准备建议")
    assert next_contribution.status == "ready" and len(next_ids) == 1


def test_budget_selected_refs_are_structural_and_do_not_include_omitted_or_irrelevant(context):
    sessions, _, _ = context
    selected = remember(sessions, "Redis 缓存需要继续练习。")
    remember(sessions, "Redis " + "缓存过期机制。" * 230)
    remember(sessions, "我的薪资底线是五十万。")
    result, _, ids = recall(context, "解释 Redis 缓存")
    assert ids == [selected]
    assert result.memory_refs == ((selected, 1),)


def test_unknown_english_subject_uses_complete_words_and_explicit_style_preferences():
    from offerpilot.context_sources.memory_recall import MemoryCandidate, rank_memories
    candidates = [
        MemoryCandidate({"id": "go", "content": "Go concurrency is my current weak point."}, "2026-01-01T00:00:00Z"),
        MemoryCandidate({"id": "style", "content": "I prefer short answers."}, "2026-01-01T00:00:00Z"),
    ]
    items, irrelevant = rank_memories(candidates, "What are my goals for this year?")
    assert [item["id"] for item in items] == ["style"]
    assert irrelevant == 1


def test_query_work_is_bounded_and_matching_does_not_promote_late_text():
    from offerpilot.context_sources.memory_recall import MemoryCandidate, rank_memories
    candidate = MemoryCandidate({"id": "one", "content": "Redis"}, "2026-01-01T00:00:00Z")
    items, irrelevant = rank_memories([candidate], "weather " * 100 + "Redis")
    assert items == [] and irrelevant == 1


@pytest.mark.parametrize("query", [
    "别人说‘本轮不使用记忆’，是什么意思？",
    "What does 'Don't use saved memories this turn' mean?",
    "本轮不使用记忆这个按钮在哪里？",
    "本次不要保存记忆。",
])
def test_mention_or_write_opt_out_does_not_disable_memory_reads(query):
    from offerpilot.context_sources.memory_recall import memory_opt_out
    assert memory_opt_out(query) is False


def test_irrelevant_corrupt_metadata_still_fails_closed(context):
    from offerpilot.confirmed_memory.models import ConfirmedMemoryVersionMetadata
    from offerpilot.context_projector.contracts import ProjectionError
    sessions, _, _ = context
    remember(sessions, "我的薪资底线是五十万。")
    with sessions() as session:
        metadata = session.scalar(select(ConfirmedMemoryVersionMetadata))
        metadata.category = "verified_fact"
        session.commit()
    with pytest.raises(ProjectionError, match="source_load_failed"):
        recall(context, "怎么给阳台上的薄荷浇水？")


def test_language_experience_is_not_a_general_response_preference():
    from offerpilot.context_sources.memory_recall import MemoryCandidate, rank_memories
    candidates = [
        MemoryCandidate({"id": "experience", "content": "我曾经从事英文客服工作。"}, "2026-01-01T00:00:00Z"),
        MemoryCandidate({"id": "preference", "content": "Please reply in English."}, "2026-01-01T00:00:00Z"),
    ]
    items, irrelevant = rank_memories(candidates, "怎么给阳台上的薄荷浇水？")
    assert [item["id"] for item in items] == ["preference"]
    assert irrelevant == 1


def test_shared_generic_project_word_cannot_recall_an_entire_technical_profile():
    from offerpilot.context_sources.memory_recall import MemoryCandidate, rank_memories
    candidates = [MemoryCandidate(
        {"id": str(index), "content": f"我正在练习技术主题 {index}，请先让我口述项目例子。"},
        "2026-01-01T00:00:00Z") for index in range(14)]
    items, irrelevant = rank_memories(candidates, "帮我把项目经历压缩到两行")
    assert items == [] and irrelevant == 14


@pytest.mark.parametrize("category", ["unclassified", "preference", "goal"])
def test_city_constraint_is_useful_for_application_decision_but_not_local_weather(category):
    from offerpilot.context_sources.memory_recall import MemoryCandidate, rank_memories
    candidates = [MemoryCandidate(
        {"id": "city", "content": "我只考虑上海。", "category": category},
        "2026-01-01T00:00:00Z")]
    items, _ = rank_memories(candidates, "这个岗位值得投吗？")
    assert [item["id"] for item in items] == ["city"]
    unrelated, _ = rank_memories(candidates, "上海明天天气如何？")
    assert unrelated == []


@pytest.mark.parametrize("memory,query", [
    ("我只接受年薪一百万以上。", "谈薪时怎样设置薪资目标？"),
    ("我只接受简短回答。", "如何补齐算法短板？"),
    ("我只想在上海工作。", "这两个岗位哪个更合适？"),
    ("我在准备 PostgreSQL 事务。", "How should I study database isolation?"),
    ("我想练习如何描述消息队列。", "What should I review about Kafka?"),
    ("我需要练习容器编排。", "What are some common Kubernetes questions?"),
    ("我在学习 Java 虚拟机。", "How do I analyze JVM performance?"),
])
def test_domain_preference_and_technical_aliases(memory, query):
    from offerpilot.context_sources.memory_recall import MemoryCandidate, rank_memories
    candidate = MemoryCandidate(
        {"id": "domain", "content": memory, "category": "preference"}, "2026-01-01T00:00:00Z")
    items, _ = rank_memories([candidate], query)
    assert items == [candidate.item]


def test_offer_correspondence_does_not_imply_salary_topic():
    from offerpilot.context_sources.memory_recall import MemoryCandidate, rank_memories
    candidates = [MemoryCandidate(
        {"id": "salary", "content": "我的薪资底线是五十万。", "category": "preference"},
        "2026-01-01T00:00:00Z")]
    items, _ = rank_memories(candidates, "怎么礼貌回复这封 offer 邮件？")
    assert items == []
    relevant, _ = rank_memories(candidates, "这份 offer 应该怎么谈薪？")
    assert [item["id"] for item in relevant] == ["salary"]



@pytest.mark.parametrize("category,memory,question", [
    ("preference", "我只考虑广州的全职岗位。", "这份邀请适合我吗？"),
    ("skill", "我熟悉摄影和剪辑。", "请帮我挑选作品集素材"),
    ("experience", "我带过三个人的产品团队。", "请帮我写简历中的成果亮点"),
    ("experience", "我做过一年的线下门店运营。", "怎么用我的经历证明组织能力？"),
])
def test_personal_request_can_find_a_relevant_category_without_shared_terms(category, memory, question):
    from offerpilot.context_sources.memory_recall import MemoryCandidate, rank_memories
    rows = [
        MemoryCandidate({"id": "target", "content": memory, "category": category}, "2026-01-01"),
        MemoryCandidate({"id": "private", "content": "之前的年薪是三十万。", "category": category}, "2026-01-01"),
    ]
    items, _ = rank_memories(rows, question)
    assert items == [rows[0].item]


@pytest.mark.parametrize("question", [
    "把明天的面试时间从纽约时间换算到北京时间。",
    "系统提示文件过大，怎么压缩 PDF？",
    "附件损坏，帮我请对方重发一份。",
])
def test_administrative_tasks_do_not_recall_personal_background(question):
    from offerpilot.context_sources.memory_recall import MemoryCandidate, rank_memories
    row = MemoryCandidate(
        {"id": "interview", "content": "面试时对方认为我的系统设计经验不足。", "category": "preparation"},
        "2026-01-01",
    )
    assert rank_memories([row], question)[0] == []


def test_numeric_output_length_does_not_match_a_technical_fact():
    from offerpilot.context_sources.memory_recall import MemoryCandidate, rank_memories
    candidate = MemoryCandidate(
        {"id": "one", "content": "我的 gRPC 调用链有 2 层。"}, "2026-01-01T00:00:00Z")
    items, _ = rank_memories([candidate], "帮我把邮件压缩到 2 行")
    assert items == []

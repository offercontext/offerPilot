from dataclasses import replace
import unittest

from offerpilot.standalone_practice.lesson import Attempt, V1, choose, project, save_first_answer


class LessonTest(unittest.TestCase):
    def test_reveal_only_after_explicit_transitions(self):
        attempt = Attempt(V1.identity)
        self.assertNotIn("choices", project(V1, attempt))
        with self.assertRaises(ValueError):
            choose(V1, attempt, V1.supported)
        answer = "  先核对原记录\n"
        attempt = save_first_answer(attempt, answer)
        self.assertEqual(project(V1, attempt)["answer"], answer)
        self.assertNotIn("reason", project(V1, attempt))
        self.assertNotIn("supported", project(V1, attempt))
        self.assertIn("choices", project(V1, attempt))
        with self.assertRaises(ValueError):
            save_first_answer(attempt, "不同原话")
        with self.assertRaises(ValueError):
            choose(V1, attempt, "not-a-choice")
        feedback = project(V1, choose(V1, attempt, V1.supported))
        self.assertEqual(feedback["outcome"], "supported")
        self.assertEqual(feedback["text_assessment"], "not_evaluated")

    def test_uncertain_is_explicit_while_no_choice_is_still_in_progress(self):
        attempt = save_first_answer(Attempt(V1.identity), "暂时不知道")
        self.assertNotIn("outcome", project(V1, attempt))
        self.assertEqual(project(V1, choose(V1, attempt, "uncertain"))["outcome"], "abstain")
        wrong = next(option.id for option in V1.choices if option.id not in {V1.supported, "uncertain"})
        self.assertEqual(project(V1, choose(V1, attempt, wrong))["outcome"], "contradicted")

    def test_a_new_default_cannot_reinterpret_an_old_attempt(self):
        attempt = save_first_answer(Attempt(V1.identity), "保留我的答案")
        newer = replace(V1, version=2, question_id="expired_receipt.v2", prompt="不同题设")
        self.assertEqual(project(newer, attempt)["status"], "version_unavailable")
        self.assertEqual(project(None, attempt)["answer"], "保留我的答案")
        self.assertNotIn("choices", project(newer, attempt))
        with self.assertRaises(ValueError):
            choose(newer, attempt, V1.supported)
        self.assertEqual(project(V1, attempt)["prompt"], V1.prompt)
        feedback = choose(V1, attempt, V1.supported)
        self.assertEqual(project(None, feedback)["outcome"], "supported")

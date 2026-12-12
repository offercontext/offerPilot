import { useLocalizedValidation } from '@/components/applicationUiText';
import { t, useLocale, getLocale } from '@/i18n';
import { useEffect, useRef, useState } from 'react';
import { ArrowLeftOutlined } from '@ant-design/icons';
import { Button, Form, Input, Select, Space } from 'antd';
import type { Application } from '@/types/application';
import type { CreateNoteInput, InterviewNote } from '@/types/note';
import type { ScheduleEvent } from '@/types/event';
import { listEvents } from '@/services/events';
import styles from './InterviewForms.module.css';

const MOOD_OPTIONS = [
  { value: 'good', get label() { return t("好"); } },
  { value: 'normal', get label() { return t("一般"); } },
  { value: 'bad', get label() { return t("差"); } },
];

interface Props {
  open: boolean;
  applications: Application[];
  initialApplication?: Application | null;
  note?: InterviewNote | null;
  initialEventID?: number | null;
  lockedEvent?: ScheduleEvent;
  lockedDraft?: CreateNoteInput;
  onLockedDraftChange?: (input: CreateNoteInput) => void;
  saving?: boolean;
  onSubmit: (input: CreateNoteInput) => void;
  onClose: () => void;
}

export default function ReviewFormDrawer({
  open,
  applications,
  initialApplication,
  note,
  initialEventID,
  lockedEvent,
  lockedDraft,
  onLockedDraftChange,
  saving = false,
  onSubmit,
  onClose,
}: Props) {
  useLocale();
  const [form] = Form.useForm<CreateNoteInput>();
  useLocalizedValidation(form);
  const [interviewEvents, setInterviewEvents] = useState<ScheduleEvent[]>([]);
  const editing = !!note;
  const retainedDraft = useRef(lockedDraft);
  retainedDraft.current = lockedDraft;
  const lockedEventId = lockedEvent?.id;

  async function loadInterviewEvents(applicationID?: number) {
    if (!applicationID) {
      setInterviewEvents([]);
      return;
    }
    try {
      const events = await listEvents({ application_id: applicationID, event_type: 'interview' });
      setInterviewEvents(events.filter((event) => event.event_type === 'interview'));
    } catch {
      setInterviewEvents([]);
    }
  }

  useEffect(() => {
    if (!open) return;

    if (note) {
      form.setFieldsValue({
        application_id: note.application_id,
        application_event_id: note.application_event_id ?? undefined,
        company: note.company,
        position: note.position,
        round: note.round,
        date: note.date,
        questions: note.questions,
        self_reflection: note.self_reflection,
        difficulty_points: note.difficulty_points,
        mood: note.mood,
      });
      void loadInterviewEvents(note.application_id);
      return;
    }

    form.resetFields();
    if (initialApplication) {
      form.setFieldsValue({
        company: initialApplication.company_name,
        position: initialApplication.position_name,
        ...(lockedEventId === undefined ? {} : retainedDraft.current),
        application_id: initialApplication.id,
        application_event_id: lockedEventId ?? initialEventID ?? undefined,
      });
      if (lockedEventId === undefined) void loadInterviewEvents(initialApplication.id);
    } else {
      setInterviewEvents([]);
    }
  }, [open, note, initialApplication, initialEventID, lockedEventId, form]);

  function handleApplicationChange(appID?: number) {
    const app = applications.find((item) => item.id === appID);
    if (!app) return;

    form.setFieldsValue({
      company: app.company_name,
      position: app.position_name,
    });
    void loadInterviewEvents(app.id);
  }

  function handleSubmit(input: CreateNoteInput) {
    if (!editing) {
      onSubmit(input);
      return;
    }

    const update: CreateNoteInput = {
      ...input,
      application_id: undefined,
      application_event_id: undefined,
    };
    delete update.application_id;
    delete update.application_event_id;

    const eventChanged = input.application_event_id !== note?.application_event_id;
    if (eventChanged && note?.application_event_id != null) {
      const confirmed = window.confirm(t("解除或更换绑定的面试事件？已有 AI 建议将标记为来源已变化。"));
      if (!confirmed) return;
      update.application_event_id = input.application_event_id ?? null;
    } else if (eventChanged && input.application_event_id != null) {
      update.application_event_id = input.application_event_id;
    }
    onSubmit(update);
  }

  if (!open) return null;

  return (
    <section className={styles.formPage} aria-label={editing ? t("编辑面试复盘") : t("新建面试复盘")}>
      <div style={{ display: 'grid', gap: 8, marginBottom: 18 }}>
        <Button
          type="link"
          icon={<ArrowLeftOutlined />}
          onClick={onClose}
          style={{ width: 'fit-content', height: 'auto', padding: 0 }}
        >
          {t("返回上一层")}</Button>
        <Space style={{ width: '100%', justifyContent: 'space-between' }} align="center" wrap>
          <h2 style={{ margin: 0 }}>{editing ? t("编辑面试复盘") : t("新建面试复盘")}</h2>
          <Space>
            <Button onClick={onClose}>{t("取消")}</Button>
            <Button type="primary" loading={saving} onClick={() => form.submit()}>
              {t("保存复盘")}</Button>
          </Space>
        </Space>
      </div>
      <Form form={form} layout="vertical" onFinish={handleSubmit}
        onValuesChange={lockedEvent ? (_changed, values) => onLockedDraftChange?.(values) : undefined}>
        {lockedEvent && initialApplication ? <div className={styles.eventSummary}><strong>{initialApplication.company_name} · {initialApplication.position_name}</strong><span>{lockedEvent.subtype || t("面试")} · {Number.isSafeInteger(lockedEvent.round) && lockedEvent.round > 0 ? `${t("第 {value0} 轮", { value0: lockedEvent.round })} · ` : ""}{new Date(lockedEvent.scheduled_at).toLocaleString(getLocale(), { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })}<br />{t("事件已锁定")}</span></div> : null}
        <Form.Item hidden={Boolean(lockedEvent)} name="application_id" label={t("关联投递")}>
          <Select
            allowClear
            showSearch
            placeholder={t("可选")}
            optionFilterProp="label"
            onChange={handleApplicationChange}
            disabled={editing || Boolean(lockedEvent)}
            options={applications.map((app) => ({
              value: app.id,
              label: `${app.company_name} / ${app.position_name}`,
            }))}
          />
        </Form.Item>

        <Form.Item hidden={Boolean(lockedEvent)} name="application_event_id" label={t("绑定面试事件")}>
          <Select
            allowClear
            disabled={Boolean(lockedEvent) || !form.getFieldValue('application_id')}
            placeholder={t("可选，仅支持面试事件")}
            options={(lockedEvent ? [lockedEvent] : interviewEvents).map((event) => ({
              value: event.id,
              label: t("{type} / {date}", {
                type: lockedEvent && Number.isSafeInteger(event.round) && event.round > 0
                  ? t("第 {value0} 轮", { value0: event.round })
                  : event.subtype || t('面试', undefined, 'interview.event'),
                date: Number.isFinite(Date.parse(event.scheduled_at))
                  ? new Date(event.scheduled_at).toLocaleString(getLocale(), { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
                  : event.scheduled_at,
              }),
            }))}
          />
        </Form.Item>

        <div className={styles.metadataFields} hidden={Boolean(lockedEvent)}>
          <Form.Item
            name="company"
            label={t("公司")}
            rules={[{ required: true, message: t("请输入公司") }]}
            style={{ flex: '1 1 135px', minWidth: 0 }}
          >
            <Input placeholder={t("公司")} />
          </Form.Item>
          <Form.Item name="position" label={t("岗位")} style={{ flex: '1 1 135px', minWidth: 0 }}>
            <Input placeholder={t("岗位")} />
          </Form.Item>
        </div>

        <div className={styles.metadataFields}>
          <Form.Item hidden={Boolean(lockedEvent)} name="round" label={t("轮次")} style={{ flex: '1 1 86px', minWidth: 0 }}>
            <Input placeholder={t("一面")} />
          </Form.Item>
          <Form.Item name="date" label={t("日期")} style={{ flex: '1 1 132px', minWidth: 0 }}>
            <Input placeholder="YYYY-MM-DD" />
          </Form.Item>
          <Form.Item name="mood" label={t("心情")} style={{ flex: '1 1 86px', minWidth: 0 }}>
            <Select options={MOOD_OPTIONS.map((option) => ({ ...option }))} allowClear placeholder={t("选择")} />
          </Form.Item>
        </div>

        <Form.Item name="questions" label={t("面试问题")}>
          <Input.TextArea rows={4} placeholder={t("记录被问到的问题")} />
        </Form.Item>
        <Form.Item name="self_reflection" label={t("自我反思")}>
          <Input.TextArea rows={4} placeholder={t("表现如何，哪里可以改进")} />
        </Form.Item>
        <Form.Item name="difficulty_points" label={t("难点/薄弱点")}>
          <Input.TextArea rows={4} placeholder={t("哪些知识点没答好")} />
        </Form.Item>
      </Form>
    </section>
  );
}

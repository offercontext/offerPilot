import { JD_BYTES, jobFields } from '@/lib/jobIntake';
import { liveText } from '@/i18n/liveText';
import { applicationUiMessage, useLocalizedValidation } from '@/components/applicationUiText';
import { t, useLocale } from '@/i18n';
import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Checkbox, Modal, Input, Form, Select, Space, Typography, message } from 'antd';
import { useQueryClient } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import { checkApplicationDuplicates, createApplicationWithJd, getApplicationCreationScope } from '@/services/applications';
import { claimPendingCreation, clearPendingCreation, loadPendingCreations, savePendingCreation } from '@/services/applicationCreationRecovery';
import type { PendingCreation } from '@/services/applicationCreationRecovery';
import './AddApplicationForm.css';
import { ONBOARDING_QUERY_KEY } from '@/services/onboarding';
import { STATUS_LABELS } from '@/types/application';
import type { Application, ApplicationCreationInput, ApplicationDuplicates, ApplicationStatus } from '@/types/application';

interface AddApplicationFormProps {
  open: boolean;
  initialStatus?: ApplicationStatus;
  onClose: () => void;
  onMatchCreated?: (application: Application, jdId: number) => void;
  onCreated?: (application: Application) => void;
}

export default function AddApplicationForm({ open, initialStatus = 'pending', onClose, onCreated, onMatchCreated }: AddApplicationFormProps) {
  useLocale();
  const STATUS_OPTIONS = (Object.entries(STATUS_LABELS) as [ApplicationStatus, string][]).map(
    ([value, label]) => ({ value, label: value === 'pending' ? t("准备投递") : value === 'applied' ? t("补录已投递") : label }),
  );

  const queryClient = useQueryClient();
  const [form] = Form.useForm();
  useLocalizedValidation(form);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const generation = useRef(0);
  const openRef = useRef(open);
  openRef.current = open;
  const [scope, setScope] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingCreation | null>(null);
  const [review, setReview] = useState<ApplicationCreationInput | null>(null);
  const [duplicates, setDuplicates] = useState<ApplicationDuplicates | null>(null);
  const [error, setError] = useState('');
  const [checkFailed, setCheckFailed] = useState(false);
  const [override, setOverride] = useState(false);
  const bypassed = useRef(new Set<string>());
  const status = Form.useWatch('status', form);
  const jdMode = Form.useWatch('jd_mode', form);
  const [reading, setReading] = useState(false);
  const importing = useRef(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const suggestions = useRef(jobFields(''));
  const edited = useRef(new Set<string>());

  function suggest(text: string) {
    const next = jobFields(text);
    for (const key of Object.keys(next) as (keyof typeof next)[]) {
      const value = form.getFieldValue(key);
      if (!edited.current.has(key) && (!value || value === suggestions.current[key])) {
        form.setFieldValue(key, next[key]);
      }
    }
    suggestions.current = next;
  }

  async function readFile(file: File) {
    if (importing.current || busyRef.current || !scope || !openRef.current) return;
    importing.current = true;
    const owner = generation.current;
    setReading(true);
    setError('');
    try {
      if (file.size > JD_BYTES || !/\.(txt|md)$/i.test(file.name)) throw new Error();
      const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
      if (!text.trim() || text.includes('\0')) throw new Error();
      if (owner !== generation.current || !openRef.current) return;
      form.setFieldValue('jd_text', text);
      suggest(text);
    } catch {
      if (owner === generation.current) setError(t('请选择有内容的 UTF-8 文本文件（TXT 或 MD，最多 60,000 字节）。'));
    } finally {
      if (owner === generation.current) {
        importing.current = false;
        setReading(false);
      }
    }
  }

  async function initialize() {
    const currentGeneration = ++generation.current;
    setError(''); setScope(null);
    try {
      const identity = await getApplicationCreationScope();
      if (generation.current !== currentGeneration || !openRef.current) return;
      const records = loadPendingCreations(identity);
      setScope(identity);
      setPending(records.find((record) => !bypassed.current.has(record.request.idempotency_key)) ?? null);
    } catch {
      if (generation.current === currentGeneration && openRef.current) setError(t("无法读取工作区或本地恢复记录，请重试；暂未提交。"));
    }
  }
  useEffect(() => {
    if (open) {
      // Permission to bypass an unknown attempt lasts for this opening only.
      bypassed.current.clear();
      importing.current = false;
      setReading(false);
      edited.current.clear();
      suggestions.current = jobFields('');
      setOverride(false);
      form.setFieldValue('status', initialStatus);
      void initialize();
    }
  }, [open]);

  const close = () => {
    generation.current++;
    form.resetFields(); setReview(null); setDuplicates(null); setOverride(false); onClose();
  };
  const cacheApplication = (application: Application) => {
    queryClient.setQueryData<Application[]>(['applications'], (previous) =>
      previous?.some((item) => item.id === application.id) ? previous : [application, ...(previous ?? [])],
    );
  };
  async function prepare() {
    if (busyRef.current || importing.current || !scope) return;
    busyRef.current = true; setBusy(true); setError('');
    const currentGeneration = generation.current;
    try {
      const values = await form.validateFields();
      if (generation.current !== currentGeneration || !openRef.current) return;
      const unresolved = loadPendingCreations(scope).find((r) => !bypassed.current.has(r.request.idempotency_key));
      if (unresolved) { setPending(unresolved); return; }
      const request: ApplicationCreationInput = {
        company_name: values.company_name, position_name: values.position_name,
        job_url: values.job_url ?? '', status: values.status ?? 'pending',
        notes: values.notes ?? '', closed_reason: values.closed_reason ?? '',
        idempotency_key: crypto.randomUUID(),
        expected_scope_id: scope,
        initial_jd: values.jd_mode !== 'later' && values.jd_text?.trim()
          ? { jd_text: values.jd_text, source_url: values.source_url?.trim() || null } : null,
      };
      setReview(request); setDuplicates(null); setCheckFailed(false);
      try {
        const checked = await checkApplicationDuplicates(request);
        if (generation.current === currentGeneration && openRef.current) setDuplicates(checked);
      } catch {
        if (generation.current === currentGeneration && openRef.current) setCheckFailed(true);
      }
    } catch (err) {
      if (err && typeof err === 'object' && 'errorFields' in err) setError(t("请补全标注的必填项，再检查重复记录。"));
      else setError(t("无法读取恢复记录，暂未提交。"));
    } finally { busyRef.current = false; setBusy(false); }
  }
  async function submit(request: ApplicationCreationInput, match = false) {
    if (busyRef.current || importing.current || !scope) return;
    busyRef.current = true; setBusy(true); setError('');
    const currentGeneration = generation.current;
    const attempt: PendingCreation = { request, status: 'submitting' };
    try {
      const unresolved = await claimPendingCreation(scope, attempt, bypassed.current);
      if (unresolved) {
        setPending(unresolved); setReview(null);
        busyRef.current = false; setBusy(false); return;
      }
    }
    catch {
      setError(t("无法保存本地恢复记录，暂未发送请求。请检查浏览器存储后重试。"));
      busyRef.current = false; setBusy(false); return;
    }
    setPending(attempt);
    let result: Awaited<ReturnType<typeof createApplicationWithJd>>;
    try { result = await createApplicationWithJd(request); }
    catch (err) {
      const statusCode = isAxiosError(err) ? err.response?.status : undefined;
      if (statusCode === 400 || statusCode === 422) {
        try { clearPendingCreation(scope, request.idempotency_key); setPending(null); }
        catch { /* Preserve recovery if cleanup fails. */ }
        setReview(request);
        setError(t("保存校验失败，未创建记录。请返回修改后重新核对。"));
      } else {
        const unknown: PendingCreation = { request, status: 'unknown' };
        setPending(unknown);
        try { savePendingCreation(scope, unknown); } catch { /* Original record remains. */ }
        setError(statusCode === 409 ? t("原请求内容发生冲突，请检查已有记录；不能换键当作恢复。") : t("创建结果未知，请使用原请求查询／恢复结果。"));
      }
      busyRef.current = false; setBusy(false); return;
    }
    try { clearPendingCreation(scope, request.idempotency_key); }
    catch { message.warning(liveText(() => t("已保存，但本地回执未清理；再次恢复会返回同一记录。"))); }
    setPending(null); setReview(null);
    cacheApplication(result);
    void queryClient.invalidateQueries({ queryKey: ['applications'] });
    void queryClient.invalidateQueries({ queryKey: ONBOARDING_QUERY_KEY });
    void queryClient.invalidateQueries({ queryKey: ['calendar'] });
    busyRef.current = false; setBusy(false);
    message.success(liveText(() => t("已保存投递")));
    if (generation.current === currentGeneration && openRef.current) {
      close();
      if (match && onMatchCreated && result.jd_version_id) onMatchCreated(result, result.jd_version_id);
      else onCreated?.(result);
    }
  }
  return (
    <Modal className="op-application-intake" title={t("添加投递")} open={open} width={640} onCancel={close} footer={null}>
      <Space direction="vertical" size="middle" style={{ width: '100%' }}>
        <div className="op-intake-steps" aria-label={t("添加投递步骤")}><span data-active={!review && !pending}>1 · {t("填写岗位")}</span><span data-active={Boolean(review)}>2 · {t("检查重复")}</span><span data-active={Boolean(pending)}>3 · {t("确认保存")}</span></div>
        {error && <Alert type="error" showIcon message={applicationUiMessage(error)} />}
        {!scope && <Button onClick={() => void initialize()}>{t("重试读取工作区")}</Button>}
        {pending ? <>
          <Alert type="warning" showIcon message={busy ? t("正在确认创建结果") : t("有一条待恢复提交")} description={t("关闭窗口不会撤销已发送的请求。恢复会使用原内容和原请求标识。")} />
          <Typography.Text strong>{pending.request.company_name} · {pending.request.position_name}</Typography.Text>
          <Typography.Text>{t("状态：")}{STATUS_LABELS[pending.request.status ?? 'pending']}</Typography.Text>
          <Button type="primary" loading={busy} onClick={() => void submit(pending.request)}>{t("查询／恢复结果")}</Button>
          <Checkbox checked={override} disabled={busy} onChange={(e) => setOverride(e.target.checked)}>{t("无法恢复且仍需另建：我理解旧提交可能已成功，另建可能产生重复记录")}</Checkbox>
          {override && <Button danger disabled={busy} onClick={() => {
            bypassed.current.add(pending.request.idempotency_key);
            setPending(null); setReview(null); setOverride(false); form.resetFields();
          }}>{t("承担重复风险，另建新草稿")}</Button>}
        </> : review ? <>
          <Typography.Title level={5}>{t("核对后确认保存")}</Typography.Title>
          <Typography.Text strong>{review.company_name} · {review.position_name}</Typography.Text>
          <Typography.Text>{t("状态：")}{STATUS_LABELS[review.status ?? 'pending']}</Typography.Text>
          <Typography.Text>{t("岗位链接：")}{review.job_url || t("未填写")}</Typography.Text>
          <Typography.Text>{t("本版 JD 来源：")}{review.initial_jd?.source_url || t("未填写")}</Typography.Text>
          <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: 240, overflow: 'auto' }}>{review.initial_jd?.jd_text ?? t("稍后补充 JD")}</pre>
          <Typography.Text>{t("备注：")}{review.notes || t("无")}</Typography.Text>
          {review.status === 'closed' && <Typography.Text>{t("关闭原因：")}{review.closed_reason}</Typography.Text>}
          {checkFailed ? <Alert type="warning" message={t("未能完成检查")} description={t("可以返回重试检查，或明确选择仍然创建。")} />
            : duplicates && <Alert type={duplicates.items.length ? 'warning' : 'info'} message={duplicates.items.length ? t("发现可能重复的投递") : t("未发现符合规则的重复记录")} />}
          {duplicates?.items.map((item) => <div key={item.id}>
            <Typography.Text>{item.company_name} · {item.position_name} · {STATUS_LABELS[item.status]}</Typography.Text>
            <div style={{ overflowWrap: 'anywhere' }}>{item.job_url || t("未填写岗位链接")}</div>
            <Button type="primary" onClick={() => { cacheApplication(item); close(); onCreated?.(item); }}>{t("打开已有记录")}</Button>
          </div>)}
          {duplicates?.has_more && <Typography.Text>{t("还有更多可能重复记录，仅展示前 20 条。")}</Typography.Text>}
          <Space><Button disabled={busy} onClick={() => {
            form.setFieldsValue({ ...review, jd_mode: review.initial_jd ? 'now' : 'later',
              jd_text: review.initial_jd?.jd_text, source_url: review.initial_jd?.source_url ?? '' });
            setReview(null);
          }}>{t("返回修改")}</Button>
            {onMatchCreated && review.initial_jd && review.status === 'pending' && duplicates && !duplicates.items.length && !checkFailed &&
              <Button type="primary" loading={busy} disabled={!scope} onClick={() => void submit(review, true)}>{t('保存并查看匹配')}</Button>}
            <Button type={onMatchCreated && review.initial_jd && review.status === 'pending' ? 'default' : checkFailed || duplicates?.items.length ? "default" : "primary"} loading={busy} disabled={!scope || (!duplicates && !checkFailed)} onClick={() => void submit(review)}>{checkFailed || duplicates?.items.length ? t("仍然创建") : t("确认保存")}</Button>
          </Space>
        </> : <Form form={form} layout="vertical" disabled={reading || busy}
          initialValues={{ status: initialStatus, jd_mode: 'auto' }}
          onValuesChange={values => {
            for (const key of Object.keys(values)) edited.current.add(key);
            if ('jd_text' in values) suggest(values.jd_text);
            if ('jd_mode' in values) suggest(values.jd_mode === 'later' ? '' : form.getFieldValue('jd_text') ?? '');
          }}>
          <div className="op-intake-row">
            <Form.Item name="jd_mode" label={t("JD 原文")}><Select options={[
              { value: 'auto', label: t('粘贴岗位信息（可选）') },
              { value: 'later', label: t("稍后补充 JD") },
              { value: 'now', label: t("现在填写／粘贴 JD") },
            ]} /></Form.Item>
            {jdMode !== 'later' && <Form.Item noStyle shouldUpdate>
              {() => <div className="op-intake-file">
                <input hidden type="file" accept=".txt,.md" ref={fileInput} onChange={event => {
                  const file = event.target.files?.[0];
                  event.target.value = '';
                  if (file && !form.getFieldValue('jd_text')) void readFile(file);
                }} />
                <Button loading={reading} disabled={!scope || busy || reading || !!form.getFieldValue('jd_text')}
                  onClick={() => fileInput.current?.click()}>{t('导入 TXT / MD')}</Button>
              </div>}
            </Form.Item>}
          </div>
          {jdMode !== 'later' &&
            <Form.Item name="jd_text" rules={[
              { required: jdMode === 'now', whitespace: true, message: t("请粘贴 JD 原文，或选择稍后补充") },
              { validator: (_, value) => new TextEncoder().encode(value ?? '').length > JD_BYTES
                ? Promise.reject(new Error(t('岗位原文最多 60,000 字节。'))) : Promise.resolve() },
            ]} extra={t('本地识别标明的公司、岗位和链接。请核对下方内容，也可直接手填。')}>
              <Input.TextArea aria-label={t("本版 JD 原文")} rows={4} placeholder={t('公司：星河科技 · 岗位：前端工程师（每项一行）')} />
            </Form.Item>}
          <div className="op-intake-row">
          <Form.Item name="company_name" label={t("公司")} rules={[{ required: true, whitespace: true, message: t("请输入公司名称") }]}><Input /></Form.Item>
          <Form.Item name="position_name" label={t("岗位")} rules={[{ required: true, whitespace: true, message: t("请输入岗位名称") }]}><Input /></Form.Item>
          </div>
          <Form.Item name="status" label={t("投递阶段")}><Select options={STATUS_OPTIONS} /></Form.Item>
          {status === 'closed' && <Form.Item name="closed_reason" label={t("关闭原因")} rules={[{ required: true, whitespace: true, message: t("请输入关闭原因") }]}><Input.TextArea rows={2} /></Form.Item>}
          <Form.Item name="job_url" label={t("岗位链接")}><Input placeholder={t("仅保存，不访问来源网址")} /></Form.Item>
          {jdMode !== 'later' && <div className="op-intake-row">
            <Form.Item name="source_url" label={t("本版 JD 来源（可选）")}><Input placeholder="https://..." /></Form.Item>
            <Button onClick={() => form.setFieldValue('source_url', form.getFieldValue('job_url') ?? '')}>{t("使用岗位链接作为本版来源")}</Button>
          </div>}
          <Form.Item name="notes" label={t("备注")}><Input.TextArea rows={2} /></Form.Item>
          <Space><Button onClick={close}>{t("取消")}</Button><Button type="primary" disabled={!scope || reading} loading={busy} onClick={() => void prepare()}>{t("核对并检查重复")}</Button></Space>
        </Form>}
        <Typography.Text type="secondary">{t("本地恢复记录被清除或换设备后，请先检查已有投递。")}</Typography.Text>
      </Space>
    </Modal>
  );
}

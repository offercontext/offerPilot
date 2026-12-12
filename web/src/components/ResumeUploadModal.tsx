import materialStyles from './MaterialWorkspace.module.css';
import { liveText } from '@/i18n/liveText';
import { t, useLocale } from '@/i18n';
import { useEffect, useState } from 'react';
import { Button, Modal, Upload, message } from 'antd';
import { InboxOutlined } from '@ant-design/icons';
import type { UploadFile } from 'antd/es/upload/interface';

interface Props {
  open: boolean;
  uploading: boolean;
  onSubmit: (file: File) => void;
  onClose: () => void;
}

export default function ResumeUploadModal({ open, uploading, onSubmit, onClose }: Props) {
  useLocale();
  const [file, setFile] = useState<File | null>(null);

  useEffect(() => {
    if (!open) setFile(null);
  }, [open]);

  const fileList: UploadFile[] = file
    ? [{ uid: file.name, name: file.name, status: 'done', size: file.size }]
    : [];

  return (
    <Modal className={materialStyles.dialog}
      title={t("上传简历")}
      open={open}
      onCancel={onClose}
      footer={[
        <Button key="cancel" onClick={onClose}>{t("取消")}</Button>,
        <Button
          key="submit"
          type="primary"
          loading={uploading}
          disabled={!file}
          onClick={() => file && onSubmit(file)}
        >
          {t("上传")}</Button>,
      ]}
    >
      <p className={materialStyles.note}>{t("仅支持含文字的 PDF，单份最大 10 MB。扫描件暂不支持识别。")}</p>
      <Upload.Dragger
        accept=".pdf"
        multiple={false}
        maxCount={1}
        fileList={fileList}
        beforeUpload={(next) => {
          if (next.size > 10 * 1024 * 1024) {
            message.error(liveText(() => t("文件过大，最大 10MB")));
            return false;
          }
          setFile(next);
          return false;
        }}
        onRemove={() => { setFile(null); return true; }}
      >
        <p className="ant-upload-drag-icon"><InboxOutlined /></p>
        <p className="ant-upload-text">{t("将 PDF 简历拖到这里")}</p>
        <p className="ant-upload-hint">{t("仅支持 .pdf · 单文件最大 10MB")}</p>
      </Upload.Dragger>
      <p className={materialStyles.note}>{t("原始文件与提取文字单独保留。AI 分类需要在上传后另行确认，分类结果不会直接覆盖已有内容。")}</p>
    </Modal>
  );
}
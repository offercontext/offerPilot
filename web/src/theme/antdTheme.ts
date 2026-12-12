import { theme as algorithms, type ThemeConfig } from 'antd';

function workspaceTheme(dark: boolean): ThemeConfig {
  const primary = dark ? '#b7b0ff' : '#5144d9';
  const paper = dark ? '#1d2032' : '#ffffff';
  const ink = dark ? '#f3f4ff' : '#1c2036';
  const muted = dark ? '#b5b8cf' : '#616b82';
  const line = dark ? '#34364d' : '#e3e6f0';
  const tint = dark ? '#323254' : '#eeedff';
  const controls = { controlHeight: 36, borderRadius: 8 };
  return {
    algorithm: dark ? algorithms.darkAlgorithm : algorithms.defaultAlgorithm,
    token: {
      fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", Arial, sans-serif',
      fontSize: 14, controlHeight: 36, controlHeightLG: 42, controlHeightSM: 30,
      borderRadius: 9, borderRadiusLG: 15, fontWeightStrong: 650,
      colorPrimary: primary, colorPrimaryText: primary, colorPrimaryHover: dark ? '#c9c3ff' : '#4336bc',
      colorPrimaryBg: tint, colorLink: primary, colorLinkHover: dark ? '#d4d0ff' : '#4033b6',
      colorSuccess: dark ? '#76e4ca' : '#067260', colorWarning: dark ? '#fcbd78' : '#9e4d07',
      colorError: dark ? '#ffa7b2' : '#b53c4b', colorInfo: dark ? '#9fcfff' : '#205eac',
      colorErrorHover: dark ? '#ffc1c7' : '#9d3040', colorErrorTextHover: dark ? '#ffc1c7' : '#9d3040',
      colorSuccessBg: dark ? '#163e3e' : '#e5f6f1',
      colorBgLayout: dark ? '#121422' : '#f5f6fa', colorBgContainer: paper, colorBgElevated: paper,
      colorText: ink, colorTextHeading: ink, colorTextSecondary: muted, colorTextDescription: muted,
      colorTextTertiary: muted, colorTextPlaceholder: dark ? '#a0a5c1' : '#6c7488',
      colorBorder: dark ? '#43465e' : '#d7dceb', colorBorderSecondary: line, colorSplit: line,
      colorBgMask: dark ? 'rgba(4, 5, 15, .62)' : 'rgba(24, 30, 58, .32)',
      boxShadow: 'var(--op-shadow-md)', boxShadowSecondary: 'var(--op-shadow-lg)',
    },
    components: {
      Button: {
        ...controls, primaryColor: dark ? '#17192c' : '#fff', dangerColor: dark ? '#17192c' : '#fff',
        primaryShadow: dark ? 'none' : '0 2px 5px #5144d928', defaultShadow: 'var(--op-shadow-sm)',
        fontWeight: 550,
      },
      Input: controls, InputNumber: controls, Select: { ...controls, optionSelectedBg: tint },
      Switch: { colorPrimary: '#6353df', colorPrimaryHover: '#5846d2' },
      Checkbox: { colorPrimary: '#6353df', colorPrimaryHover: '#5846d2' },
      Tag: { borderRadiusSM: 6 }, Alert: { borderRadiusLG: 11 },
      Card: { borderRadiusLG: 15, paddingLG: 21, headerFontSize: 17 },
      Modal: { borderRadiusLG: 17 }, Segmented: { borderRadius: 10, itemSelectedColor: primary },
      Tabs: { itemColor: muted, itemSelectedColor: primary, horizontalItemGutter: 28 },
    },
  };
}

export const lightTheme = workspaceTheme(false);
export const darkTheme = workspaceTheme(true);

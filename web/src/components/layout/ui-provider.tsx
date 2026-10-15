'use client';
import ptBR from 'antd/locale/pt_BR';
import { App, ConfigProvider } from 'antd';
import './toast.css';
export const UiProvider = ({ children }: { children: React.ReactNode }) => {
  return <ConfigProvider locale={ptBR} theme={{ token: {
    fontSize: 12,
    colorLink: '#245ae8', colorLinkHover: '#1d4cc9', colorLinkActive: '#173fae', colorInfo: '#245ae8',
    colorPrimary: '#245ae8', colorPrimaryHover: '#1d4cc9', colorPrimaryActive: '#173fae',
    colorPrimaryBg: '#edf2ff', colorPrimaryBgHover: '#dfe8ff',
    controlItemBgActive: '#edf2ff', controlItemBgActiveHover: '#dfe8ff', controlItemBgHover: '#f5f6f7',
    colorText: '#181e27', colorTextSecondary: '#6b7077', colorTextPlaceholder: '#878880',
    colorBgContainer: '#ffffff', colorBgElevated: '#ffffff', colorBorder: '#d4d8de',
    colorSuccess: '#4f7953', colorError: '#b94e3c', borderRadius: 8,
    controlOutline: 'transparent', controlOutlineWidth: 0,
    boxShadowSecondary: '0 4px 16px rgba(17,18,16,0.08)',
  }, components: {
    Tabs: { itemSelectedColor: '#245ae8', itemHoverColor: '#1d4cc9', itemActiveColor: '#173fae', inkBarColor: '#245ae8' },
    Pagination: { itemActiveColor: '#245ae8', itemActiveColorHover: '#1d4cc9' },
    Message: { contentPadding: '10px 14px' },
    Input: { activeBorderColor: '#245ae8', hoverBorderColor: '#a2aaa0', activeShadow: 'none', errorActiveShadow: 'none', warningActiveShadow: 'none' },
    InputNumber: { activeBorderColor: '#245ae8', activeShadow: 'none' },
    Select: { activeBorderColor: '#245ae8', hoverBorderColor: '#a2aaa0', activeOutlineColor: 'transparent', optionSelectedBg: '#edf2ff', optionSelectedColor: '#245ae8', optionActiveBg: '#f5f6f7', optionSelectedFontWeight: 500 },
    DatePicker: { activeBorderColor: '#245ae8', hoverBorderColor: '#a2aaa0', activeShadow: 'none', cellActiveWithRangeBg: '#edf2ff', cellHoverWithRangeBg: '#dfe8ff', cellHoverBg: '#f0f1f2', cellRangeBorderColor: '#cad8ff' },
    Button: { primaryShadow: 'none', defaultShadow: 'none', dangerShadow: 'none' },
    Tree: { nodeSelectedBg: '#edf2ff', nodeHoverBg: '#f5f6f7' },
  } }}><App component={false} message={{ stack: false, maxCount: 3 }}>{children}</App></ConfigProvider>;
}

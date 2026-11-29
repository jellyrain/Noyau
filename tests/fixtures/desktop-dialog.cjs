const { dialog } = require('electron');

// 将原生对话框交给测试读取并确认，继续走示例桌面程序的退出流程。
dialog.showMessageBox = async ({ message }) => {
  console.log(message);
  return { response: 0, checkboxChecked: false };
};
require('../../src/examples/desktop');

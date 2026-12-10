export function taskCard(title: string): string {
  if (!/^EVA3-APPIUM-(?:0[3-6]|CAM|GPS)-[a-f\d-]{36}(?:-editada)?$/i.test(title)) {
    throw new Error('Título de prueba no autorizado para localizar la tarjeta.');
  }
  return "//app-tasks[not(contains(concat(' ',normalize-space(@class),' '),' ion-page-hidden '))]" +
    "//ion-item[contains(concat(' ',normalize-space(@class),' '),' task-card ')]" +
    `[.//div[contains(concat(' ',normalize-space(@class),' '),' task-info ')]/h3[normalize-space(.)='${title}']]`;
}

export const cardInfo = "//div[contains(concat(' ',normalize-space(@class),' '),' task-info ')]";

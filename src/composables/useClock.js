import { ref } from 'vue';

const hm = ref('00:00');
const sec = ref('00');
const dateStr = ref('');
let timer = null;

const DAYS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

function tick() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  hm.value = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
  sec.value = pad(now.getSeconds());
  dateStr.value = `${DAYS[now.getDay()]} · ${pad(now.getDate())} ${MONTHS[now.getMonth()]} ${now.getFullYear()}`;
}

export function useClock() {
  if (!timer) {
    tick();
    timer = setInterval(tick, 1000);
  }
  return { hm, sec, dateStr };
}

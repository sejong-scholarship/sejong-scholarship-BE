// 관리자 비밀번호의 argon2id 해시를 만든다 (ADMIN_PASSWORD_HASH용).
// 비밀번호는 인자가 아니라 표준입력으로 받아 셸 기록에 남지 않는다. 터미널이면 입력이 화면에 보이지 않는다.
// 사용: npm run admin:hash   (또는 파이프: printf '%s' "$PW" | npm run admin:hash --silent)
import * as argon2 from 'argon2';

function readHidden(prompt) {
  return new Promise((resolve, reject) => {
    const { stdin, stderr } = process;
    stderr.write(prompt);
    let buf = '';
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === '\u0003') {
          stdin.setRawMode(false);
          stderr.write('\n');
          reject(new Error('취소됨'));
          return;
        }
        if (ch === '\r' || ch === '\n' || ch === '\u0004') {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off('data', onData);
          stderr.write('\n');
          resolve(buf);
          return;
        }
        if (ch === '\u007f' || ch === '\b') buf = buf.slice(0, -1);
        else buf += ch;
      }
    };
    stdin.on('data', onData);
  });
}

async function readPiped() {
  let data = '';
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) data += chunk;
  return data.replace(/\r?\n$/, '');
}

const password = process.stdin.isTTY ? await readHidden('관리자 비밀번호: ') : await readPiped();
if (process.stdin.isTTY) {
  const again = await readHidden('한 번 더: ');
  if (again !== password) {
    console.error('두 입력이 다릅니다');
    process.exit(1);
  }
}
if (password.length < 12) {
  console.error('비밀번호는 12자 이상이어야 합니다');
  process.exit(1);
}
console.log(await argon2.hash(password, { type: argon2.argon2id }));

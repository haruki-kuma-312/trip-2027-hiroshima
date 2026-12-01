import { createGas } from './fake-gas.mjs';

const gas = createGas();
const ctx = gas.ctx;
const sheets = gas.sheets;
const props = gas.props;
const vm = { runInContext: (src) => gas.run(src) };

let fails = 0;
const t = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fails++;
  console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : '\n   got  ' + JSON.stringify(got) + '\n   want ' + JSON.stringify(want));
};
const post = (body) => gas.post(body);
const PASS = 'test-pass-1234';
const call = (action, extra = {}) => post({ action, passcode: PASS, ...extra });

// ── 合言葉 ──
t('合言葉が未設定 → 何もしない', post({ action: 'list', passcode: 'x' }).error, 'no_passcode');
props.set('PASSCODE', PASS);
t('合言葉なし', post({ action: 'list' }).error, 'bad_passcode');
t('合言葉が違う', post({ action: 'list', passcode: 'wrong' }).error, 'bad_passcode');
t('合言葉が違う（前方一致）', post({ action: 'list', passcode: PASS + 'x' }).error, 'bad_passcode');
t('合言葉が違う（書き込み）', post({ action: 'create', passcode: 'wrong', place: { name: 'x', proposer: 'てつ' } }).error, 'bad_passcode');
t('合言葉が違うと、書き込まれない', (sheets.get('places')?.getLastRow() ?? 0), 0);
t('合言葉が違う（resolveLink）', post({ action: 'resolveLink', passcode: 'wrong', url: 'https://www.google.com/maps/@1,2' }).error, 'bad_passcode');
t('合言葉が違う（listPrep）', post({ action: 'listPrep', passcode: '' }).error, 'bad_passcode');
t('合言葉が違う（listMoney）', post({ action: 'listMoney', passcode: null }).error, 'bad_passcode');
t('合言葉が数字でも比較できる', post({ action: 'list', passcode: 1234 }).error, 'bad_passcode');
t('GET はデータを返さない', gas.get().places, undefined);
t('合言葉が正しい', call('list').ok, true);
t('知らない操作', call('nope').error, 'unknown_action');
t('不正なJSON', gas.post('xx').error, 'bad_request');
t('prototype名の操作は通らない', call('toString').error, 'unknown_action');

// ── 初期データ ──
gas.run('seedPrep()');
let prep = call('listPrep');
t('seedPrep：決めること2件', prep.polls.map((p) => p.question), ['何泊にする？', '出発日は？']);
t('seedPrep：選択肢3つ（出発日は空）', prep.options.map((o) => [o.pollId, o.label]), [[1, '2泊3日'], [1, '3泊4日'], [1, '4泊5日']]);
t('seedPrep：やること8件', prep.tasks.length, 8);
t('seedPrep：期限', prep.tasks.slice(0, 3).map((x) => x.due), ['2027-01-08 10:00', '2027-02-23 10:00', '']);
t('seedPrep：買い方', prep.tasks.map((x) => x.buy), ['事前のみ', '事前のみ', '事前のみ', '事前のみ', '事前のみ', '当日のみ', 'どちらでも', '要確認']);
t('seedPrep：期限ありのメモに注意書き', prep.tasks.slice(0, 2).every((x) => x.note.includes('出発日が決まったら期限を直す')), true);
t('seedPrep：担当なし・まだ', prep.tasks.every((x) => x.assignees.length === 0 && x.status === 'まだ'), true);
gas.run('seedPrep()');
t('seedPrep を2回呼んでも増えない', call('listPrep').tasks.length, 8);

// ── 投票 ──
t('投票', call('vote', { pollId: 1, person: 'ゆーじ', optionId: 2 }).ok, true);
call('vote', { pollId: 1, person: 'てつ', optionId: 2 });
call('vote', { pollId: 1, person: 'ばやし', optionId: 1 });
t('投票の変更（1人1票）', (call('vote', { pollId: 1, person: 'ばやし', optionId: 3 }), call('listPrep').votes.filter((v) => v.person === 'ばやし')), [{ pollId: 1, person: 'ばやし', optionId: 3 }]);
t('票の数', call('listPrep').votes.length, 3);
t('票を外す', (call('vote', { pollId: 1, person: 'ばやし', optionId: 0 }), call('listPrep').votes.length), 2);
t('他の質問の選択肢には投票できない', call('vote', { pollId: 2, person: 'ゆーじ', optionId: 1 }).error, 'not_found');
t('知らない人は投票できない', call('vote', { pollId: 1, person: '誰か', optionId: 1 }).error, 'invalid');
t('決定', call('decide', { pollId: 1, optionId: 2, person: 'いわき' }).poll.decidedOptionId, 2);
t('決定者が残る', call('listPrep').polls[0].decidedBy, 'いわき');
t('決定の取り消し', call('decide', { pollId: 1, optionId: 0, person: 'てつ' }).poll.decidedOptionId, null);
t('質問を足す', call('createPoll', { poll: { question: ' 行きの交通は？ ', options: ['夜行', '夜行', '飛行機', ' '], createdBy: 'てつ' } }).options.map((o) => o.label), ['夜行', '飛行機']);
t('質問が空', call('createPoll', { poll: { question: ' ', createdBy: 'てつ' } }).error, 'invalid');
t('選択肢を足す（出発日）', call('addOption', { pollId: 2, label: '3/23(火)', person: 'ゆーじ' }).option.label, '3/23(火)');
t('同じ選択肢は足せない', call('addOption', { pollId: 2, label: '3/23(火)', person: 'てつ' }).error, 'invalid');
t('数式のような文字も、そのまま文字として入る', call('addOption', { pollId: 2, label: '=1+1', person: 'てつ' }).option.label, '=1+1');

// ── タスク ──
t('担当に入る（やる）', call('assignTask', { id: 1, person: 'てつ', on: true }).task.assignees, ['てつ']);
t('担当に入る（2人目・並びは名前順）', call('assignTask', { id: 1, person: 'ゆーじ', on: true }).task.assignees, ['ゆーじ', 'てつ']);
t('同じ人が2回やるを押しても1人', call('assignTask', { id: 1, person: 'てつ', on: true }).task.assignees, ['ゆーじ', 'てつ']);
t('担当から外れる（やめる）', call('assignTask', { id: 1, person: 'てつ', on: false }).task.assignees, ['ゆーじ']);
t('知らない人は担当になれない', call('assignTask', { id: 1, person: 'x', on: true }).error, 'invalid');
let r = call('updateTask', { id: 1, person: 'いわき', changes: { status: '済み' } });
t('済みにすると、済ませた人が入る', [r.task.status, r.task.doneBy, !!r.task.doneAt], ['済み', 'いわき', true]);
const firstDoneAt = r.task.doneAt;
r = call('updateTask', { id: 1, person: 'てつ', changes: { note: 'x' } });
t('済みのまま他を直しても、済ませた人は変わらない', [r.task.doneBy, r.task.doneAt === firstDoneAt], ['いわき', true]);
r = call('updateTask', { id: 1, person: 'てつ', changes: { status: 'やってる' } });
t('済みから戻すと、済ませた人は消える', [r.task.status, r.task.doneBy, r.task.doneAt], ['やってる', '', '']);
t('期限の形が不正', call('updateTask', { id: 1, person: 'てつ', changes: { due: '2027/1/8' } }).error, 'invalid');
t('存在しない日付', call('updateTask', { id: 1, person: 'てつ', changes: { due: '2027-02-30' } }).error, 'invalid');
t('存在しない時刻', call('updateTask', { id: 1, person: 'てつ', changes: { due: '2027-02-20 25:00' } }).error, 'invalid');
t('期限を消す', call('updateTask', { id: 1, person: 'てつ', changes: { due: '' } }).task.due, '');
t('日付だけの期限', call('updateTask', { id: 1, person: 'てつ', changes: { due: '2027-03-01' } }).task.due, '2027-03-01');
t('リンクは http のみ', call('updateTask', { id: 1, person: 'てつ', changes: { link: 'javascript:alert(1)' } }).error, 'invalid');
t('リンクを入れる', call('updateTask', { id: 1, person: 'てつ', changes: { link: 'https://example.com/a' } }).task.link, 'https://example.com/a');
t('状態が不正', call('updateTask', { id: 1, person: 'てつ', changes: { status: 'ほげ' } }).error, 'invalid');
t('やることが空', call('updateTask', { id: 1, person: 'てつ', changes: { title: ' ' } }).error, 'invalid');
t('タスクを足す', call('createTask', { person: 'てつ', task: { title: ' 傘を買う ', due: '2027-03-10', buy: '事前のみ' } }).task.id, 9);
t('削除（論理）', (call('updateTask', { id: 9, person: 'てつ', changes: { deleted: true } }), call('listPrep').tasks.some((x) => x.id === 9)), false);
t('削除の取り消し', (call('updateTask', { id: 9, person: 'てつ', changes: { deleted: false } }), call('listPrep').tasks.some((x) => x.id === 9)), true);
t('削除したタスクには担当を付けられない', (call('updateTask', { id: 9, person: 'てつ', changes: { deleted: true } }), call('assignTask', { id: 9, person: 'てつ', on: true }).error), 'not_found');

// ── 立て替え ──
const ex = (o) => call('createExpense', { expense: { title: '夕食', amount: 4001, payer: 'ゆーじ', forWhom: ['ゆーじ', 'ばやし', 'いわき', 'てつ'], date: '2027-03-23', ...o } });
r = ex({});
t('立て替えを足す', [r.ok, r.expense.id, r.expense.amount, r.expense.forWhom], [true, 1, 4001, ['ゆーじ', 'ばやし', 'いわき', 'てつ']]);
t('金額が0', ex({ amount: 0 }).error, 'invalid');
t('金額が小数', ex({ amount: 10.5 }).error, 'invalid');
t('金額が文字', ex({ amount: 'abc' }).error, 'invalid');
t('金額が大きすぎる', ex({ amount: 100000000 }).error, 'invalid');
t('誰の分かが空', ex({ forWhom: [] }).error, 'invalid');
t('払った人が不正', ex({ payer: '誰か' }).error, 'invalid');
t('日付が不正', ex({ date: '2027-13-01' }).error, 'invalid');
t('何にが空', ex({ title: '' }).error, 'invalid');
t('誰の分か：重複と不正は除く', ex({ forWhom: ['てつ', 'てつ', 'x', 'ゆーじ'] }).expense.forWhom, ['ゆーじ', 'てつ']);
t('タスクに紐づけ', ex({ taskId: 1 }).expense.taskId, 1);
r = call('updateExpense', { id: 1, changes: { amount: 5000, note: '二次会込み' } });
t('立て替えの修正', [r.expense.amount, r.expense.note], [5000, '二次会込み']);
t('立て替えの削除（論理）', (call('updateExpense', { id: 3, changes: { deleted: true } }), call('listMoney').expenses.map((e) => e.id)), [1, 2]);
t('立て替えの削除を取り消す', (call('updateExpense', { id: 3, changes: { deleted: false } }), call('listMoney').expenses.map((e) => e.id)), [1, 2, 3]);

// ── 精算のチェック ──
r = call('paySettlement', { from: 'てつ', to: 'ゆーじ', amount: 1250, person: 'てつ' });
t('払ったチェック', [r.ok, r.settlement.from, r.settlement.to, r.settlement.amount, r.settlement.checkedBy, !!r.settlement.checkedAt], [true, 'てつ', 'ゆーじ', 1250, 'てつ', true]);
t('直後の同じチェックは二重にならない', (call('paySettlement', { from: 'てつ', to: 'ゆーじ', amount: 1250, person: 'いわき' }), call('listMoney').settlements.length), 1);
t('自分から自分へは不正', call('paySettlement', { from: 'てつ', to: 'てつ', amount: 100, person: 'てつ' }).error, 'invalid');
t('金額0は不正', call('paySettlement', { from: 'てつ', to: 'ゆーじ', amount: 0, person: 'てつ' }).error, 'invalid');
t('チェックを外す', (call('unpaySettlement', { id: 1 }), call('listMoney').settlements.length), 0);
t('外したあとにもう一度チェック', call('paySettlement', { from: 'てつ', to: 'ゆーじ', amount: 1250, person: 'てつ' }).settlement.id, 2);

// ── 既存の機能が壊れていない ──
r = call('create', { place: { name: '宮島口', category: '飲食', proposer: 'てつ' } });
t('切符の発券（既存）', [r.ok, r.place.name], [true, '宮島口']);
t('行きたい度（既存）', call('rate', { placeId: r.place.id, person: 'てつ', stars: 4 }).stars, 4);
t('一覧（既存）', call('list').places.length, 1);
t('一覧に準備のデータは混ざらない', Object.keys(call('list')).sort(), ['ok', 'places', 'ratings']);

// ── パンチ（行きたい度）：付ける・付け直す・外す ──
{
  const pl = call('create', { place: { name: 'テスト用の切符', proposer: 'てつ' } }).place;
  const mine = () => call('list').ratings.filter((r) => Number(r.placeId) === pl.id && r.person === 'てつ').map((r) => Number(r.stars));
  t('パンチ：付ける', [call('rate', { placeId: pl.id, person: 'てつ', stars: 2 }).ok, mine()], [true, [2]]);
  t('パンチ：付け直す', [call('rate', { placeId: pl.id, person: 'てつ', stars: 5 }).ok, mine()], [true, [5]]);
  t('パンチ：外す', [call('rate', { placeId: pl.id, person: 'てつ', stars: 0 }).ok, mine()], [true, []]);
  t('パンチ：6は不可', call('rate', { placeId: pl.id, person: 'てつ', stars: 6 }).error, 'invalid');
}

console.log(fails ? `\n${fails} 件失敗` : '\nすべて成功');
process.exit(fails ? 1 : 0);

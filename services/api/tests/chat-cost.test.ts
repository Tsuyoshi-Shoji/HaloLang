import { expect, it } from 'vitest';
import { estimateChatMicroyen, readChatCostCalibration } from '../src/domain/chat-cost.js';
import { MemoryChatRepository } from '../src/repositories/chat-repository.js';

it('試験係数で入力のUTF-8長と出力上限を予約し、別モデルの係数を流用しない', () => {
  const calibration = readChatCostCalibration('test:2:3:7');
  const cost = (input: string) => estimateChatMicroyen(calibration, 'test', '指示', [{ role: 'user', content: input }]);
  expect(cost('あ') - cost('a')).toBe(4);
  expect(cost('a')).toBe(Buffer.byteLength('{"instructions":"指示","input":[{"role":"user","content":"a"}]}') * 2 + 512 * 3 + 7);
  expect(() => estimateChatMicroyen(calibration, 'other', '', [])).toThrow(expect.objectContaining({ statusCode: 503 }));
});

it.each(['disabled', 'test:0:1:0', 'test:1:-2:0', 'test:1:1:99999999999999999999'])(
  '未校正・無効な試験設定 %s は推定を有効化しない', (setting) => {
    expect(readChatCostCalibration(setting)).toBeUndefined();
  },
);

it('同じ予約は重複適用せず、残額ちょうどを許可し1マイクロ円の超過を拒否する', async () => {
  const repo = new MemoryChatRepository();
  const reset = Math.floor(Date.now() / 1000) + 3600;
  for (const id of ['a', 'b', 'c']) {
    await repo.claimRequest({ sessionId: 'owner', requestId: id, fingerprint: id, expiresAt: reset });
  }
  const reserve = (id: string, cost: number) => repo.reserveFreeChatCost('owner', id, '2028-02', cost, reset);
  await expect(reserve('a', 14_000_000)).resolves.toBe(true);
  await expect(reserve('a', 14_000_000)).rejects.toMatchObject({ statusCode: 409 });
  await expect(reserve('b', 1_000_000)).resolves.toBe(true);
  await expect(reserve('c', 1)).resolves.toBe(false);
});

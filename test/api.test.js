import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createApp, createMemoryStore } from "../src/app.js";

let server;
let baseUrl;

before(async () => {
  const app = createApp(createMemoryStore());
  await new Promise((resolve) => {
    server = app.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  await new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  });
});

async function createReservation(overrides = {}) {
  const payload = {
    roomId: "haitang",
    date: "2035-07-11",
    startTime: "09:00",
    endTime: "10:00",
    organizer: "测试用户",
    title: "待取消预约",
    ...overrides
  };
  const response = await fetch(`${baseUrl}/api/reservations`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload)
  });
  assert.equal(response.status, 201);
  return (await response.json()).reservation;
}

async function deleteReservation(id) {
  return fetch(`${baseUrl}/api/reservations/${encodeURIComponent(id)}`, {
    method: "DELETE"
  });
}

async function getRooms(date, startTime, endTime) {
  const response = await fetch(
    `${baseUrl}/api/rooms?date=${date}&startTime=${startTime}&endTime=${endTime}`
  );
  assert.equal(response.status, 200);
  return (await response.json()).rooms;
}

test("健康检查返回服务状态", async () => {
  const response = await fetch(`${baseUrl}/api/health`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    status: "ok",
    service: "meeting-room-api"
  });
});

test("可以查询会议室并创建预约", async () => {
  const roomsResponse = await fetch(
    `${baseUrl}/api/rooms?date=2035-06-15&startTime=10:00&endTime=11:00`
  );
  const roomsBody = await roomsResponse.json();
  assert.equal(roomsResponse.status, 200);
  assert.equal(roomsBody.rooms.length, 4);
  assert.equal(roomsBody.rooms.every((room) => room.available), true);

  const createResponse = await fetch(`${baseUrl}/api/reservations`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      roomId: "haitang",
      date: "2035-06-15",
      startTime: "10:00",
      endTime: "11:00",
      organizer: "测试用户",
      title: "项目评审"
    })
  });
  const createBody = await createResponse.json();

  assert.equal(createResponse.status, 201);
  assert.equal(createBody.reservation.roomName, "海棠厅");

  const listResponse = await fetch(`${baseUrl}/api/reservations?date=2035-06-15`);
  const listBody = await listResponse.json();
  assert.equal(listBody.reservations.length, 1);
  assert.equal(listBody.reservations[0].title, "项目评审");
});

test("拒绝同一会议室的重叠预约", async () => {
  const response = await fetch(`${baseUrl}/api/reservations`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      roomId: "haitang",
      date: "2035-06-15",
      startTime: "10:30",
      endTime: "11:30",
      organizer: "另一用户",
      title: "冲突会议"
    })
  });
  const body = await response.json();

  assert.equal(response.status, 409);
  assert.match(body.error, /已被预约/);
});

test("拒绝不合法的时间段", async () => {
  const response = await fetch(`${baseUrl}/api/reservations`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      roomId: "xinghe",
      date: "2035-06-16",
      startTime: "12:00",
      endTime: "11:00",
      organizer: "测试用户",
      title: "错误时间"
    })
  });

  assert.equal(response.status, 400);
});

test("删除预约返回 204 空响应并立即释放会议室时段", async () => {
  const reservation = await createReservation();

  const beforeRooms = await getRooms("2035-07-11", "09:00", "10:00");
  assert.equal(beforeRooms.find((room) => room.id === "haitang").available, false);

  const deleteResponse = await deleteReservation(reservation.id);
  assert.equal(deleteResponse.status, 204);
  assert.equal(await deleteResponse.text(), "");

  const listResponse = await fetch(`${baseUrl}/api/reservations?date=2035-07-11`);
  const listBody = await listResponse.json();
  assert.deepEqual(listBody.reservations, []);

  const afterRooms = await getRooms("2035-07-11", "09:00", "10:00");
  assert.equal(afterRooms.find((room) => room.id === "haitang").available, true);

  const rebookResponse = await fetch(`${baseUrl}/api/reservations`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      roomId: "haitang",
      date: "2035-07-11",
      startTime: "09:00",
      endTime: "10:00",
      organizer: "重新预约用户",
      title: "重新预约同一时段"
    })
  });
  assert.equal(rebookResponse.status, 201);
});

test("删除不存在的预约返回 404", async () => {
  const response = await deleteReservation("00000000-0000-4000-8000-000000000000");
  const body = await response.json();

  assert.equal(response.status, 404);
  assert.deepEqual(body, { error: "预约不存在或已取消" });
});

test("重复删除同一预约第二次返回 404", async () => {
  const reservation = await createReservation({
    roomId: "yunshan",
    date: "2035-07-12",
    startTime: "10:00",
    endTime: "11:00",
    title: "重复删除预约"
  });

  const firstResponse = await deleteReservation(reservation.id);
  assert.equal(firstResponse.status, 204);

  const secondResponse = await deleteReservation(reservation.id);
  const secondBody = await secondResponse.json();
  assert.equal(secondResponse.status, 404);
  assert.deepEqual(secondBody, { error: "预约不存在或已取消" });

  const listResponse = await fetch(`${baseUrl}/api/reservations?date=2035-07-12`);
  const listBody = await listResponse.json();
  assert.deepEqual(listBody.reservations, []);
});

test("删除一条预约不影响同日的其他预约", async () => {
  const haitang = await createReservation({
    roomId: "haitang",
    date: "2035-07-13",
    title: "待取消的预约"
  });
  const xinghe = await createReservation({
    roomId: "xinghe",
    date: "2035-07-13",
    title: "需要保留的预约"
  });

  const deleteResponse = await deleteReservation(haitang.id);
  assert.equal(deleteResponse.status, 204);

  const listResponse = await fetch(`${baseUrl}/api/reservations?date=2035-07-13`);
  const listBody = await listResponse.json();
  assert.equal(listBody.reservations.length, 1);
  assert.equal(listBody.reservations[0].id, xinghe.id);
  assert.equal(listBody.reservations[0].title, "需要保留的预约");

  const rooms = await getRooms("2035-07-13", "09:00", "10:00");
  assert.equal(rooms.find((room) => room.id === "haitang").available, true);
  assert.equal(rooms.find((room) => room.id === "xinghe").available, false);

  const cleanupResponse = await deleteReservation(xinghe.id);
  assert.equal(cleanupResponse.status, 204);
});

test("非法或缺失的预约 ID 返回 400 且不泄露内部信息", async () => {
  const invalidResponse = await deleteReservation("not-a-uuid");
  const invalidBody = await invalidResponse.json();

  assert.equal(invalidResponse.status, 400);
  assert.equal(typeof invalidBody.error, "string");
  assert.ok(invalidBody.error.length > 0);
  assert.doesNotMatch(JSON.stringify(invalidBody), /\/workspace|app\.js|at\s/);

  const missingResponse = await fetch(`${baseUrl}/api/reservations`, {
    method: "DELETE"
  });
  const missingBody = await missingResponse.json();
  assert.equal(missingResponse.status, 400);
  assert.equal(typeof missingBody.error, "string");
  assert.ok(missingBody.error.length > 0);
});

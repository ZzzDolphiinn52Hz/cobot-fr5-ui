import type { SoftwareStopOutcome } from '../types/robot';

export const stopFeedback: Record<SoftwareStopOutcome, string> = {
  confirmed: 'Telemetry đã xác nhận các trục robot dừng.',
  cancelled_pending: 'Đã hủy lệnh đang chờ trước khi gửi.',
  requested: 'Đã yêu cầu dừng phần mềm. Đang thiếu xác nhận robot đã dừng.',
  unknown: 'Chưa xác định kết quả dừng phần mềm. Kiểm tra robot và bộ điều khiển.',
};

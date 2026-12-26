// 馬達模型：與 WPILib DCMotor 相同的直流馬達線性模型
//   R = 12 V ÷ 堵轉電流、Kv = 空轉角速度 ÷ (12 V − R × 空轉電流)、Kt = 堵轉扭力 ÷ 堵轉電流
//   電流 I = (V − ω ÷ Kv) ÷ R，扭力 τ = Kt × I
// 來源：WPILib DCMotor 類別文件、MathWorks Simscape「DC Motor」、CTRE／WCP 與 REV 官方馬達數據。

export const MOTORS = [
  { id: 'kx60', name: 'Kraken X60 (Trap)', rpm: 6000, Ts: 7.09, Is: 366, If: 2, src: 'WCP' },
  { id: 'kx60foc', name: 'Kraken X60 (FOC)', rpm: 5800, Ts: 9.37, Is: 483, If: 2, src: 'WCP' },
  { id: 'kx44', name: 'Kraken X44 (Trap)', rpm: 7758, Ts: 4.11, Is: 279, If: 3, src: 'WCP' },
  { id: 'kx44foc', name: 'Kraken X44 (FOC)', rpm: 7368, Ts: 5.01, Is: 329, If: 3, src: 'WCP' },
  { id: 'vortex', name: 'NEO Vortex', rpm: 6784, Ts: 3.6, Is: 211, If: 3.6, src: 'REV' },
  { id: 'neo', name: 'NEO v1.1', rpm: 5676, Ts: 2.6, Is: 105, If: 1.8, src: 'REV' },
  { id: 'neo550', name: 'NEO 550', rpm: 11000, Ts: 0.97, Is: 100, If: 1.4, src: 'REV' },
  { id: 'falcon', name: 'Falcon 500', rpm: 6380, Ts: 4.69, Is: 257, If: 1.5, src: 'Team 3255' },
  { id: 'cim', name: 'CIM', rpm: 5310, Ts: 2.425, Is: 133, If: 2.7, src: 'VEX Robotics CIM 規格' }
];

export const motorOptions = () => MOTORS.map((m) => [m.id, m.name]);

export const G = 9.80665;
const RPM = (2 * Math.PI) / 60;

export function motorById(id) {
  return MOTORS.find(m => m.id === id) || MOTORS[0];
}

export function motorModel(m) {
  const R = 12 / m.Is;
  const kv = (m.rpm * RPM) / (12 - R * m.If);
  const kt = m.Ts / m.Is;
  return { R, kv, kt };
}

// 單一馬達在轉速 ω（rad/s）、電壓 V 下的電流；有電流限制時夾在 ±limit
export function motorCurrent(mm, omega, V, limit) {
  let I = (V - omega / mm.kv) / mm.R;
  if (limit > 0) I = Math.max(-limit, Math.min(limit, I));
  return I;
}

import type { Employee } from '@/types';
import type { Staff } from './ops';

const emp = (id: string, name: string, role: Employee['role'], phone: string, domain: string, status: Employee['status'], lastActive: string): Employee => ({
  id, name, role, phone, email: `${name.toLowerCase().split(' ')[0]}@${domain}`, status, lastActive,
});

export const royalStaff: Staff = {
  device: "Ali's Redmi Note 13",
  location: 'Lahore, Pakistan',
  employees: [
    emp('emp-owner', 'Ali Raza', 'owner', '+92 300 5550110', 'royalelectronics.example.pk', 'active', '2026-11-28T09:20:00'),
    emp('emp-hina', 'Hina Malik', 'administrator', '+92 321 5550124', 'royalelectronics.example.pk', 'active', '2026-11-28T08:10:00'),
    emp('emp-usman', 'Usman Tariq', 'manager', '+92 321 5550131', 'royalelectronics.example.pk', 'active', '2026-11-28T09:02:00'),
    emp('emp-bilal', 'Bilal Ahmed', 'salesperson', '+92 333 5550145', 'royalelectronics.example.pk', 'active', '2026-11-27T19:30:00'),
    emp('emp-sadia', 'Sadia Noor', 'accountant', '+92 345 5550168', 'royalelectronics.example.pk', 'active', '2026-11-26T16:45:00'),
    emp('emp-farhan', 'Farhan Ali', 'salesperson', '+92 311 5550172', 'royalelectronics.example.pk', 'invited', '2026-11-20T12:00:00'),
  ],
};

export const cityStaff: Staff = {
  device: "Sana's Galaxy A54",
  location: 'Karachi, Pakistan',
  employees: [
    emp('emp-owner', 'Sana Ahmed', 'owner', '+92 321 5550120', 'citygeneralstore.example.pk', 'active', '2026-11-28T09:05:00'),
    emp('emp-imran', 'Imran Sheikh', 'manager', '+92 333 5550141', 'citygeneralstore.example.pk', 'active', '2026-11-28T08:40:00'),
    emp('emp-nida', 'Nida Farooq', 'salesperson', '+92 345 5550153', 'citygeneralstore.example.pk', 'active', '2026-11-27T20:10:00'),
    emp('emp-zubair', 'Zubair Hussain', 'accountant', '+92 302 5550166', 'citygeneralstore.example.pk', 'invited', '2026-11-22T11:00:00'),
  ],
};

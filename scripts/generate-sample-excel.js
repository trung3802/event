const path = require('path');
const fs = require('fs');
const ExcelJS = require('exceljs');

async function run() {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('DanhSachNhanVien');

  ws.columns = [
    { header: 'Employee ID', key: 'emp_id', width: 15 },
    { header: 'Full Name', key: 'full_name', width: 25 },
    { header: 'Group', key: 'group', width: 12 },
    { header: 'Quản đốc', key: 'manager', width: 16 },
    { header: 'Section', key: 'section', width: 14 },
    { header: 'Thâm niên', key: 'seniority', width: 12 },
    { header: 'Ca làm việc', key: 'shift', width: 14 },
    { header: 'Nghỉ sinh', key: 'is_ml', width: 12 },
    { header: 'Đã trúng giải', key: 'last_year', width: 15 }
  ];

  const proAMgrs = ['Khởi', 'Trang', 'Hoàng Loan', 'Bình', 'Vũ Nga'];
  const proBMgrs = ['Mến', 'Loan', 'Bách', 'Lan'];
  const ho = ['Nguyễn', 'Trần', 'Lê', 'Phạm', 'Hoàng', 'Vũ', 'Đặng', 'Bùi'];
  const dem = ['Thị', 'Văn', 'Thanh', 'Minh', 'Ngọc', 'Hồng'];
  const ten = ['Lan', 'Hương', 'Sơn', 'Huyền', 'Nhung', 'Oanh', 'Thủy', 'Huân', 'Phi', 'Bắc', 'Tươi', 'Lý'];

  let idSeq = 80001;
  const pick = (arr, i) => arr[i % arr.length];
  const makeName = (i) => `${pick(ho, i)} ${pick(dem, i * 3)} ${pick(ten, i * 7)}`;

  const addBatch = (count, group, mgrList, shifts) => {
    for (let i = 0; i < count; i++) {
      const empId = String(idSeq++).padStart(6, '0');
      const mgr = mgrList.length ? pick(mgrList, i) : '';
      const shift = pick(shifts, i);
      const seniority = Number(((i % 15) + 0.5).toFixed(1));
      const isMl = i % 37 === 0 ? 1 : 0;
      const lastYear = i % 29 === 0 ? ((i % 3) + 1) : (i % 5 === 0 ? 4 : 0);
      const row = ws.addRow({
        emp_id: empId,
        full_name: makeName(idSeq),
        group,
        manager: mgr,
        section: `${group.slice(0, 3)}-${(i % 8) + 1}`,
        seniority,
        shift,
        is_ml: isMl,
        last_year: lastYear
      });
      row.getCell(1).numFmt = '@';
    }
  };

  addBatch(150, 'PRO_A', proAMgrs, ['C1', 'C2']);
  addBatch(150, 'PRO_B', proBMgrs, ['C1', 'C2']);
  addBatch(60, 'CCD_IDL', ['CCD, IDL'], ['BDC1', 'BDC2', 'WH2']);
  addBatch(40, 'NE', [''], ['C1']);

  const outDir = path.join(__dirname, '../data');
  if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, 'sample_employees.xlsx');
  await wb.xlsx.writeFile(outPath);
  console.log('Generated sample file:', outPath);
}

run().catch(console.error);

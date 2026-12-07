import type { StateSeed } from './locations.data';

/**
 * Phase 4 Expansion: Additional Indian States structured as
 * State -> District -> Assembly Constituency -> Mandal/Taluk -> Village/Town.
 */
export const EXPANSION_STATES_SEED: StateSeed[] = [
  {
    code: 'IN-KA',
    name: 'Karnataka',
    districts: [
      {
        code: 'IN-KA-BLR',
        name: 'Bengaluru Urban',
        constituencies: [
          {
            code: 'IN-KA-BLR-C01',
            name: 'Shivajinagar',
            mandals: [
              {
                code: 'IN-KA-BLR-M01',
                name: 'Bengaluru North',
                villages: [{ code: 'IN-KA-BLR-V01', name: 'Indiranagar' }]
              }
            ]
          }
        ]
      },
      { code: 'IN-KA-MYS', name: 'Mysuru' },
      { code: 'IN-KA-DWD', name: 'Dharwad' }
    ]
  },
  {
    code: 'IN-TN',
    name: 'Tamil Nadu',
    districts: [
      {
        code: 'IN-TN-CHN',
        name: 'Chennai',
        constituencies: [
          {
            code: 'IN-TN-CHN-C01',
            name: 'Mylapore',
            mandals: [
              {
                code: 'IN-TN-CHN-M01',
                name: 'Mylapore Taluk',
                villages: [{ code: 'IN-TN-CHN-V01', name: 'Adyar' }]
              }
            ]
          }
        ]
      },
      { code: 'IN-TN-CBE', name: 'Coimbatore' },
      { code: 'IN-TN-MDU', name: 'Madurai' }
    ]
  },
  {
    code: 'IN-MH',
    name: 'Maharashtra',
    districts: [
      {
        code: 'IN-MH-MUM',
        name: 'Mumbai Suburban',
        constituencies: [
          {
            code: 'IN-MH-MUM-C01',
            name: 'Bandra West',
            mandals: [
              {
                code: 'IN-MH-MUM-M01',
                name: 'Andheri Taluk',
                villages: [{ code: 'IN-MH-MUM-V01', name: 'Bandra' }]
              }
            ]
          }
        ]
      },
      { code: 'IN-MH-PUN', name: 'Pune' },
      { code: 'IN-MH-NGP', name: 'Nagpur' }
    ]
  },
  {
    code: 'IN-KL',
    name: 'Kerala',
    districts: [
      { code: 'IN-KL-TVM', name: 'Thiruvananthapuram' },
      { code: 'IN-KL-EKM', name: 'Ernakulam' }
    ]
  },
  {
    code: 'IN-OD',
    name: 'Odisha',
    districts: [
      { code: 'IN-OD-KRD', name: 'Khordha' },
      { code: 'IN-OD-CTC', name: 'Cuttack' }
    ]
  },
  {
    code: 'IN-DL',
    name: 'Delhi',
    districts: [
      { code: 'IN-DL-NDL', name: 'New Delhi' },
      { code: 'IN-DL-SDL', name: 'South Delhi' }
    ]
  }
];

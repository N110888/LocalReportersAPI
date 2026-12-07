export interface VillageSeed {
  code: string;
  name: string;
}

export interface MandalSeed {
  code: string;
  name: string;
  villages?: VillageSeed[];
}

export interface ConstituencySeed {
  code: string;
  name: string;
  mandals?: MandalSeed[];
}

export interface DistrictSeed {
  code: string;
  name: string;
  constituencies?: ConstituencySeed[];
}

export interface StateSeed {
  code: string;
  name: string;
  districts: DistrictSeed[];
}

/**
 * Structured Location Master Data for Initial Launch: Andhra Pradesh (26 districts)
 * & Telangana (33 districts), with representative Assembly Constituencies, Mandals,
 * and Villages/Towns. Designed for incremental expansion without breaking stable IDs/codes.
 */
export const INITIAL_LOCATIONS_SEED: StateSeed[] = [
  {
    code: 'IN-AP',
    name: 'Andhra Pradesh',
    districts: [
      { code: 'IN-AP-ASR', name: 'Alluri Sitharama Raju' },
      { code: 'IN-AP-AKP', name: 'Anakapalli' },
      {
        code: 'IN-AP-ATP',
        name: 'Ananthapuramu',
        constituencies: [
          {
            code: 'IN-AP-ATP-C01',
            name: 'Anantapur Urban',
            mandals: [
              {
                code: 'IN-AP-ATP-M01',
                name: 'Anantapur',
                villages: [
                  { code: 'IN-AP-ATP-V01', name: 'Anantapur (M Corp)' },
                  { code: 'IN-AP-ATP-V02', name: 'Rudrampeta' }
                ]
              }
            ]
          }
        ]
      },
      { code: 'IN-AP-ANN', name: 'Annamayya' },
      { code: 'IN-AP-BPT', name: 'Bapatla' },
      { code: 'IN-AP-CTR', name: 'Chittoor' },
      {
        code: 'IN-AP-EG',
        name: 'East Godavari',
        constituencies: [
          {
            code: 'IN-AP-EG-C01',
            name: 'Rajahmundry City',
            mandals: [
              {
                code: 'IN-AP-EG-M01',
                name: 'Rajamahendravaram Urban',
                villages: [{ code: 'IN-AP-EG-V01', name: 'Rajamahendravaram' }]
              }
            ]
          }
        ]
      },
      { code: 'IN-AP-ELR', name: 'Eluru' },
      {
        code: 'IN-AP-GNT',
        name: 'Guntur',
        constituencies: [
          {
            code: 'IN-AP-GNT-C01',
            name: 'Guntur East',
            mandals: [
              {
                code: 'IN-AP-GNT-M01',
                name: 'Guntur East',
                villages: [
                  { code: 'IN-AP-GNT-V01', name: 'Guntur' },
                  { code: 'IN-AP-GNT-V02', name: 'Gorantla' }
                ]
              }
            ]
          },
          {
            code: 'IN-AP-GNT-C02',
            name: 'Mangalagiri',
            mandals: [
              {
                code: 'IN-AP-GNT-M02',
                name: 'Mangalagiri',
                villages: [
                  { code: 'IN-AP-GNT-V03', name: 'Mangalagiri' },
                  { code: 'IN-AP-GNT-V04', name: 'Tadepalle' }
                ]
              }
            ]
          }
        ]
      },
      { code: 'IN-AP-KKD', name: 'Kakinada' },
      { code: 'IN-AP-KNS', name: 'Dr. B. R. Ambedkar Konaseema' },
      { code: 'IN-AP-KRS', name: 'Krishna' },
      {
        code: 'IN-AP-KNL',
        name: 'Kurnool',
        constituencies: [
          {
            code: 'IN-AP-KNL-C01',
            name: 'Kurnool',
            mandals: [
              {
                code: 'IN-AP-KNL-M01',
                name: 'Kurnool Urban',
                villages: [{ code: 'IN-AP-KNL-V01', name: 'Kurnool' }]
              }
            ]
          }
        ]
      },
      { code: 'IN-AP-NDL', name: 'Nandyal' },
      {
        code: 'IN-AP-NTR',
        name: 'NTR',
        constituencies: [
          {
            code: 'IN-AP-NTR-C01',
            name: 'Vijayawada Central',
            mandals: [
              {
                code: 'IN-AP-NTR-M01',
                name: 'Vijayawada Central',
                villages: [
                  { code: 'IN-AP-NTR-V01', name: 'Vijayawada' },
                  { code: 'IN-AP-NTR-V02', name: 'Gunadala' }
                ]
              }
            ]
          },
          {
            code: 'IN-AP-NTR-C02',
            name: 'Vijayawada East',
            mandals: [
              {
                code: 'IN-AP-NTR-M02',
                name: 'Vijayawada East',
                villages: [{ code: 'IN-AP-NTR-V03', name: 'Patamata' }]
              }
            ]
          }
        ]
      },
      { code: 'IN-AP-PLN', name: 'Palnadu' },
      { code: 'IN-AP-PVP', name: 'Parvathipuram Manyam' },
      { code: 'IN-AP-PKM', name: 'Prakasam' },
      { code: 'IN-AP-NLR', name: 'Sri Potti Sriramulu Nellore' },
      { code: 'IN-AP-SSS', name: 'Sri Sathya Sai' },
      { code: 'IN-AP-SKL', name: 'Srikakulam' },
      {
        code: 'IN-AP-TPT',
        name: 'Tirupati',
        constituencies: [
          {
            code: 'IN-AP-TPT-C01',
            name: 'Tirupati',
            mandals: [
              {
                code: 'IN-AP-TPT-M01',
                name: 'Tirupati Urban',
                villages: [
                  { code: 'IN-AP-TPT-V01', name: 'Tirupati' },
                  { code: 'IN-AP-TPT-V02', name: 'Tirumala' }
                ]
              }
            ]
          }
        ]
      },
      {
        code: 'IN-AP-VSP',
        name: 'Visakhapatnam',
        constituencies: [
          {
            code: 'IN-AP-VSP-C01',
            name: 'Visakhapatnam East',
            mandals: [
              {
                code: 'IN-AP-VSP-M01',
                name: 'Visakhapatnam Urban',
                villages: [
                  { code: 'IN-AP-VSP-V01', name: 'MVP Colony' },
                  { code: 'IN-AP-VSP-V02', name: 'Rushikonda' }
                ]
              }
            ]
          },
          {
            code: 'IN-AP-VSP-C02',
            name: 'Bheemunipatnam',
            mandals: [
              {
                code: 'IN-AP-VSP-M02',
                name: 'Bheemunipatnam',
                villages: [{ code: 'IN-AP-VSP-V03', name: 'Bheemili' }]
              }
            ]
          }
        ]
      },
      { code: 'IN-AP-VZM', name: 'Vizianagaram' },
      { code: 'IN-AP-WG', name: 'West Godavari' },
      { code: 'IN-AP-YSR', name: 'YSR Kadapa' }
    ]
  },
  {
    code: 'IN-TG',
    name: 'Telangana',
    districts: [
      { code: 'IN-TG-ADB', name: 'Adilabad' },
      { code: 'IN-TG-KTG', name: 'Bhadradri Kothagudem' },
      { code: 'IN-TG-HNK', name: 'Hanumakonda' },
      {
        code: 'IN-TG-HYD',
        name: 'Hyderabad',
        constituencies: [
          {
            code: 'IN-TG-HYD-C01',
            name: 'Jubilee Hills',
            mandals: [
              {
                code: 'IN-TG-HYD-M01',
                name: 'Shaikpet',
                villages: [
                  { code: 'IN-TG-HYD-V01', name: 'Jubilee Hills' },
                  { code: 'IN-TG-HYD-V02', name: 'Banjara Hills' }
                ]
              }
            ]
          },
          {
            code: 'IN-TG-HYD-C02',
            name: 'Khairatabad',
            mandals: [
              {
                code: 'IN-TG-HYD-M02',
                name: 'Khairatabad',
                villages: [
                  { code: 'IN-TG-HYD-V03', name: 'Somajiguda' },
                  { code: 'IN-TG-HYD-V04', name: 'Panjagutta' }
                ]
              }
            ]
          },
          {
            code: 'IN-TG-HYD-C03',
            name: 'Secunderabad',
            mandals: [
              {
                code: 'IN-TG-HYD-M03',
                name: 'Secunderabad',
                villages: [{ code: 'IN-TG-HYD-V05', name: 'Begumpet' }]
              }
            ]
          }
        ]
      },
      { code: 'IN-TG-JGT', name: 'Jagtial' },
      { code: 'IN-TG-JGN', name: 'Jangaon' },
      { code: 'IN-TG-BPL', name: 'Jayashankar Bhupalpally' },
      { code: 'IN-TG-GDW', name: 'Jogulamba Gadwal' },
      { code: 'IN-TG-KMR', name: 'Kamareddy' },
      {
        code: 'IN-TG-KRM',
        name: 'Karimnagar',
        constituencies: [
          {
            code: 'IN-TG-KRM-C01',
            name: 'Karimnagar',
            mandals: [
              {
                code: 'IN-TG-KRM-M01',
                name: 'Karimnagar Urban',
                villages: [{ code: 'IN-TG-KRM-V01', name: 'Karimnagar' }]
              }
            ]
          }
        ]
      },
      {
        code: 'IN-TG-KHM',
        name: 'Khammam',
        constituencies: [
          {
            code: 'IN-TG-KHM-C01',
            name: 'Khammam',
            mandals: [
              {
                code: 'IN-TG-KHM-M01',
                name: 'Khammam Urban',
                villages: [{ code: 'IN-TG-KHM-V01', name: 'Khammam' }]
              }
            ]
          }
        ]
      },
      { code: 'IN-TG-KBA', name: 'Kumuram Bheem Asifabad' },
      { code: 'IN-TG-MHB', name: 'Mahabubabad' },
      { code: 'IN-TG-MBN', name: 'Mahabubnagar' },
      { code: 'IN-TG-MNC', name: 'Mancherial' },
      { code: 'IN-TG-MDK', name: 'Medak' },
      {
        code: 'IN-TG-MDL',
        name: 'Medchal-Malkajgiri',
        constituencies: [
          {
            code: 'IN-TG-MDL-C01',
            name: 'Kukatpally',
            mandals: [
              {
                code: 'IN-TG-MDL-M01',
                name: 'Kukatpally',
                villages: [{ code: 'IN-TG-MDL-V01', name: 'KPHB Colony' }]
              }
            ]
          }
        ]
      },
      { code: 'IN-TG-MLG', name: 'Mulugu' },
      { code: 'IN-TG-NGK', name: 'Nagarkurnool' },
      { code: 'IN-TG-NLG', name: 'Nalgonda' },
      { code: 'IN-TG-NRP', name: 'Narayanpet' },
      { code: 'IN-TG-NRM', name: 'Nirmal' },
      {
        code: 'IN-TG-NZB',
        name: 'Nizamabad',
        constituencies: [
          {
            code: 'IN-TG-NZB-C01',
            name: 'Nizamabad Urban',
            mandals: [
              {
                code: 'IN-TG-NZB-M01',
                name: 'Nizamabad North',
                villages: [{ code: 'IN-TG-NZB-V01', name: 'Nizamabad' }]
              }
            ]
          }
        ]
      },
      { code: 'IN-TG-PDP', name: 'Peddapalli' },
      { code: 'IN-TG-RJS', name: 'Rajanna Sircilla' },
      {
        code: 'IN-TG-RR',
        name: 'Rangareddy',
        constituencies: [
          {
            code: 'IN-TG-RR-C01',
            name: 'Serilingampally',
            mandals: [
              {
                code: 'IN-TG-RR-M01',
                name: 'Serilingampally',
                villages: [
                  { code: 'IN-TG-RR-V01', name: 'Gachibowli' },
                  { code: 'IN-TG-RR-V02', name: 'Madhapur' }
                ]
              }
            ]
          }
        ]
      },
      { code: 'IN-TG-SRD', name: 'Sangareddy' },
      { code: 'IN-TG-SDP', name: 'Siddipet' },
      { code: 'IN-TG-SRP', name: 'Suryapet' },
      { code: 'IN-TG-VKB', name: 'Vikarabad' },
      { code: 'IN-TG-WNP', name: 'Wanaparthy' },
      {
        code: 'IN-TG-WGL',
        name: 'Warangal',
        constituencies: [
          {
            code: 'IN-TG-WGL-C01',
            name: 'Warangal East',
            mandals: [
              {
                code: 'IN-TG-WGL-M01',
                name: 'Warangal',
                villages: [{ code: 'IN-TG-WGL-V01', name: 'Warangal' }]
              }
            ]
          }
        ]
      },
      { code: 'IN-TG-YBG', name: 'Yadadri Bhuvanagiri' }
    ]
  }
];

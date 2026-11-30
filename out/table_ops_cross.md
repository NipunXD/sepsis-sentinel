| method                         | model   | train   | test   |   budget |   alerts_per_100bd |   sensitivity |   median_lead_h |    nna |   utility |
|:-------------------------------|:--------|:--------|:-------|---------:|-------------------:|--------------:|----------------:|-------:|----------:|
| uncalibrated @0.5              | lgbm    | B       | A      |          |             54.836 |         0.542 |               9 | 18.51  |     0.17  |
| utility-optimal (no budget)    | lgbm    | B       | A      |          |             92.188 |         0.751 |              10 | 22.442 |     0.23  |
| calibrated + budget            | lgbm    | B       | A      |       20 |             31.549 |         0.344 |               7 | 16.797 |     0.107 |
| budget re-fit on target (full) | lgbm    | B       | A      |       20 |             20.249 |         0.246 |               6 | 15.068 |     0.075 |
| uncalibrated @0.5              | gru     | B       | A      |          |             62.685 |         0.696 |              12 | 16.486 |     0.177 |
| utility-optimal (no budget)    | gru     | B       | A      |          |            102.434 |         0.874 |              12 | 21.431 |     0.115 |
| calibrated + budget            | gru     | B       | A      |       20 |             70.55  |         0.737 |              12 | 17.5   |     0.162 |
| budget re-fit on target (full) | gru     | B       | A      |       20 |             19.012 |         0.263 |              10 | 13.245 |     0.079 |
| uncalibrated @0.5              | lgbm    | A       | B      |          |             26.147 |         0.511 |              12 | 14.137 |     0.245 |
| utility-optimal (no budget)    | lgbm    | A       | B      |          |             53.227 |         0.659 |              10 | 22.298 |     0.241 |
| calibrated + budget            | lgbm    | A       | B      |       20 |              9.88  |         0.349 |              12 |  7.812 |     0.199 |
| budget re-fit on target (full) | lgbm    | A       | B      |       20 |             19.934 |         0.467 |              12 | 11.785 |     0.245 |
| uncalibrated @0.5              | gru     | A       | B      |          |             10.291 |         0.367 |              12 |  7.75  |     0.211 |
| utility-optimal (no budget)    | gru     | A       | B      |          |             30.399 |         0.533 |              12 | 15.762 |     0.203 |
| calibrated + budget            | gru     | A       | B      |       20 |              7.588 |         0.345 |              12 |  6.076 |     0.209 |
| budget re-fit on target (full) | gru     | A       | B      |       20 |             17.516 |         0.441 |              12 | 10.97  |     0.208 |
